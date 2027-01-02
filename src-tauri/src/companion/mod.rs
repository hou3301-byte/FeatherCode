pub mod e2ee;
mod projects;
pub mod relay_client;
pub mod tunnel;

use crate::codex::{
    is_already_running_error, EnvConnectionSnapshot, EnvironmentManager, QueuedTurnEntry,
};
use crate::commands::{
    detect_file_preview_kind, fuzzy_search_workspace_inner, read_workspace_preview_inner,
};
use crate::companion::e2ee::{generate_e2ee_key, generate_room_id};
use crate::companion::relay_client::{RelayClientHandle, RelayRuntimeStatus};
use crate::diagnostics::DiagnosticsStore;
use crate::git::inspect_git_workspace;
use crate::security::{validate_safe_path, validate_ssh_host};
use crate::storage::LocalStore;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::extract::Request;
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use include_dir::{include_dir, Dir};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, watch, Mutex, RwLock};
use tunnel::{ReverseTunnelHandle, SleepInhibitor, TunnelRuntimeStatus};
use uuid::Uuid;

const PREF_KEY_COMPANION_CONFIG: &str = "companion_config_v1";
const SESSION_COOKIE_NAME: &str = "fc_companion_session";
const SESSION_TTL_SECS: i64 = 30 * 24 * 3600; // 30 天，可随时一键吊销

static MOBILE_DIST_DIR: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../dist-mobile");

const DEFAULT_RELAY_URL: &str = "https://relay.335210.xyz";

fn default_relay_url() -> String {
    DEFAULT_RELAY_URL.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionConfig {
    #[serde(default)]
    pub lan_ip:String,
    #[serde(default="generate_e2ee_key")]
    pub lan_key:String,
    pub enabled: bool,
    pub port: u16,
    pub access_token: String,
    pub public_url: Option<String>,
    pub tunnel_enabled: bool,
    pub tunnel_ssh_host: Option<String>,
    pub tunnel_remote_port: u16,
    pub prevent_sleep: bool,
    #[serde(default)]
    pub relay_enabled: bool,
    #[serde(default = "default_relay_url")]
    pub relay_url: String,
    #[serde(default = "generate_room_id")]
    pub relay_room_id: String,
    #[serde(default = "generate_e2ee_key")]
    pub relay_e2ee_key: String,
}

impl CompanionConfig {
    pub fn generate_default() -> Self {
        Self {
            lan_ip:String::new(),lan_key:generate_e2ee_key(),
            enabled: false,
            port: 4789,
            access_token: generate_access_token(),
            public_url: None,
            tunnel_enabled: false,
            tunnel_ssh_host: None,
            tunnel_remote_port: 4789,
            prevent_sleep: true,
            relay_enabled: true,
            relay_url: DEFAULT_RELAY_URL.to_string(),
            relay_room_id: generate_room_id(),
            relay_e2ee_key: generate_e2ee_key(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionConfigPatch {
    pub lan_ip:Option<String>,
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub public_url: Option<String>,
    pub tunnel_enabled: Option<bool>,
    pub tunnel_ssh_host: Option<String>,
    pub tunnel_remote_port: Option<u16>,
    pub prevent_sleep: Option<bool>,
    pub relay_enabled: Option<bool>,
    pub relay_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionStatus {
    pub running: bool,
    pub listen_addr: Option<String>,
    pub active_sessions: usize,
    pub active_ws_clients: usize,
    pub tunnel_state: String,
    pub tunnel_detail: Option<String>,
    pub relay_state: String,
    pub relay_detail: Option<String>,
    pub prevent_sleep_active: bool,
    pub last_error: Option<String>,
    pub config: CompanionConfig,
}

#[derive(Debug, Clone)]
struct AuthSession {
    expires_at: i64,
}

#[derive(Debug, Default)]
struct LoginFailureRecord {
    failures: u32,
    locked_until: i64,
}

pub fn generate_access_token() -> String {
    let a = Uuid::new_v4().simple().to_string();
    let b = Uuid::new_v4().simple().to_string();
    format!("fc_{}{}", &a[..24], &b[..24])
}

/// 常量时间字节对比，防止令牌比对出现时序侧信道
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

mod push;
mod lan;
struct GatewaySharedState {
    devices: RwLock<HashMap<String,Option<push::Activity>>>,
    destinations: Mutex<std::collections::VecDeque<(String,String,String)>>,
    store: Arc<LocalStore>,
    manager: Arc<EnvironmentManager>,
    diagnostics: Arc<DiagnosticsStore>,
    access_token: RwLock<String>,
    sessions: RwLock<HashMap<String, AuthSession>>,
    rate_limits: Mutex<HashMap<String, LoginFailureRecord>>,
    ws_clients: AtomicUsize,
    revoke_tx: broadcast::Sender<()>,
}

impl GatewaySharedState {
    async fn verify_auth(&self, headers: &HeaderMap, query_token: Option<&str>) -> bool {
        // 1. Authorization: Bearer <session_token or access_token>（供原生 iOS App 或 API 客户端）
        if let Some(auth_hdr) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
            if let Some(bearer) = auth_hdr.strip_prefix("Bearer ").map(str::trim) {
                if self.is_valid_session_or_token(bearer).await {
                    return true;
                }
            }
        }
        // 2. HttpOnly Cookie（供移动端 PWA 浏览器）
        if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
            for part in cookie_hdr.split(';') {
                let trimmed = part.trim();
                if let Some(val) = trimmed.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
                    if self.is_valid_session(val.trim()).await {
                        return true;
                    }
                }
            }
        }
        // 3. WebSocket 场景允许 query 传已签发 sessionToken（用于不支持自定义 Header 的原生 WS 客户端）
        if let Some(qt) = query_token {
            if self.is_valid_session(qt.trim()).await {
                return true;
            }
        }
        false
    }

    async fn is_valid_session(&self, sid: &str) -> bool {
        if sid.is_empty() {
            return false;
        }
        let now = Utc::now().timestamp();
        let guard = self.sessions.read().await;
        guard
            .get(sid)
            .map(|sess| sess.expires_at > now)
            .unwrap_or(false)
    }

    async fn is_valid_session_or_token(&self, candidate: &str) -> bool {
        if self.is_valid_session(candidate).await {
            return true;
        }
        let expected = self.access_token.read().await;
        constant_time_eq(candidate, &expected)
    }

    async fn check_rate_limit(&self, client_key: &str) -> Result<(), i64> {
        let now = Utc::now().timestamp();
        let guard = self.rate_limits.lock().await;
        if let Some(rec) = guard.get(client_key) {
            if rec.locked_until > now {
                return Err(rec.locked_until - now);
            }
        }
        Ok(())
    }

    async fn record_login_failure(&self, client_key: &str) {
        let now = Utc::now().timestamp();
        let mut guard = self.rate_limits.lock().await;
        let rec = guard.entry(client_key.to_string()).or_default();
        rec.failures = rec.failures.saturating_add(1);
        if rec.failures >= 10 {
            rec.locked_until = now + 300;
        } else if rec.failures >= 5 {
            rec.locked_until = now + 60;
        }
    }

    async fn clear_login_failure(&self, client_key: &str) {
        self.rate_limits.lock().await.remove(client_key);
    }

    async fn create_session(&self) -> String {
        let sid = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let expires_at = Utc::now().timestamp() + SESSION_TTL_SECS;
        self.sessions
            .write()
            .await
            .insert(sid.clone(), AuthSession { expires_at });
        sid
    }

    async fn revoke_all_sessions(&self) {
        self.devices.write().await.clear();
        self.destinations.lock().await.clear();
        self.sessions.write().await.clear();
        let _ = self.revoke_tx.send(());
    }
}

struct RunningServer {
    port: u16,
    shutdown_tx: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
    tunnel: Option<ReverseTunnelHandle>,
    relay: Option<RelayClientHandle>,
    sleep_inhibitor: Option<SleepInhibitor>,
}

pub struct CompanionGateway {
    store: Arc<LocalStore>,
    diagnostics: Arc<DiagnosticsStore>,
    shared: Arc<GatewaySharedState>,
    config: RwLock<CompanionConfig>,
    running: Mutex<Option<RunningServer>>,
    tunnel_status: Arc<RwLock<TunnelRuntimeStatus>>,
    relay_status: Arc<RwLock<RelayRuntimeStatus>>,
    last_error: RwLock<Option<String>>,
}

impl CompanionGateway {
    pub fn new(
        store: Arc<LocalStore>,
        manager: Arc<EnvironmentManager>,
        diagnostics: Arc<DiagnosticsStore>,
    ) -> Arc<Self> {
        let loaded = load_config_from_store(&store);
        let (revoke_tx, _) = broadcast::channel(32);
        let shared = Arc::new(GatewaySharedState {
            devices: Default::default(),
            destinations: Default::default(),
            store: store.clone(),
            manager,
            diagnostics: diagnostics.clone(),
            access_token: RwLock::new(loaded.access_token.clone()),
            sessions: RwLock::new(HashMap::new()),
            rate_limits: Mutex::new(HashMap::new()),
            ws_clients: AtomicUsize::new(0),
            revoke_tx,
        });
        Arc::new(Self {
            store,
            diagnostics,
            shared,
            config: RwLock::new(loaded),
            running: Mutex::new(None),
            tunnel_status: Arc::new(RwLock::new(TunnelRuntimeStatus::default())),
            relay_status: Arc::new(RwLock::new(RelayRuntimeStatus::default())),
            last_error: RwLock::new(None),
        })
    }

    /// 应用启动时如果上次保存为 enabled=true，则自动恢复监听与隧道
    pub async fn auto_start_if_enabled(self: &Arc<Self>) {
        tokio::spawn(push::listen(self.shared.clone()));
        let cfg = self.config.read().await.clone();
        if cfg.enabled {
            if let Err(e) = self.apply_runtime(&cfg).await {
                self.diagnostics.warn(
                    "companion",
                    None,
                    format!("伴侣网关自动启动失败：{}", e),
                );
            }
        }
    }

    pub async fn get_status(&self) -> CompanionStatus {
        let cfg = self.config.read().await.clone();
        let run_guard = self.running.lock().await;
        let (is_running, listen_addr, prevent_sleep_active) = match run_guard.as_ref() {
            Some(srv) => (
                true,
                Some(format!("127.0.0.1:{}", srv.port)),
                srv.sleep_inhibitor.is_some(),
            ),
            None => (false, None, false),
        };
        drop(run_guard);

        let now = Utc::now().timestamp();
        let active_sessions = self
            .shared
            .sessions
            .read()
            .await
            .values()
            .filter(|s| s.expires_at > now)
            .count();
        let t_st = self.tunnel_status.read().await.clone();
        let r_st = self.relay_status.read().await.clone();
        let err = self.last_error.read().await.clone();

        CompanionStatus {
            running: is_running,
            listen_addr,
            active_sessions,
            active_ws_clients: self.shared.ws_clients.load(Ordering::Relaxed),
            tunnel_state: t_st.state,
            tunnel_detail: t_st.detail,
            relay_state: r_st.state,
            relay_detail: r_st.detail,
            prevent_sleep_active,
            last_error: err,
            config: cfg,
        }
    }

    pub async fn update_config(
        self: &Arc<Self>,
        patch: CompanionConfigPatch,
    ) -> Result<CompanionStatus, String> {
        let mut next = self.config.read().await.clone();
        if let Some(enabled) = patch.enabled {
            next.enabled = enabled;
        }
        if let Some(ip)=patch.lan_ip {lan::address(&ip)?;next.lan_ip=ip.trim().into();}
        if let Some(port) = patch.port {
            if port < 1024 {
                return Err("本地监听端口必须在 1024~65535 之间".to_string());
            }
            next.port = port;
        }
        if let Some(url) = patch.public_url {
            let trimmed = url.trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() {
                next.public_url = None;
            } else if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
                next.public_url = Some(trimmed);
            } else {
                return Err("公网访问地址必须以 https:// 或 http:// 开头".to_string());
            }
        }
        if let Some(te) = patch.tunnel_enabled {
            next.tunnel_enabled = te;
        }
        if let Some(host) = patch.tunnel_ssh_host {
            let trimmed = host.trim();
            if trimmed.is_empty() {
                next.tunnel_ssh_host = None;
            } else {
                next.tunnel_ssh_host =
                    Some(validate_ssh_host(trimmed).map_err(|e| e.to_string())?);
            }
        }
        if let Some(rp) = patch.tunnel_remote_port {
            if rp < 1024 {
                return Err("远端转发端口必须在 1024~65535 之间".to_string());
            }
            next.tunnel_remote_port = rp;
        }
        if let Some(ps) = patch.prevent_sleep {
            next.prevent_sleep = ps;
        }
        if let Some(re) = patch.relay_enabled {
            next.relay_enabled = re;
        }
        if let Some(ru) = patch.relay_url {
            let trimmed = ru.trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() {
                next.relay_url = DEFAULT_RELAY_URL.to_string();
            } else if trimmed.starts_with("https://")
                || trimmed.starts_with("http://")
                || trimmed.starts_with("wss://")
                || trimmed.starts_with("ws://")
            {
                next.relay_url = trimmed;
            } else {
                return Err("中继地址必须以 https:// 或 wss:// 开头".to_string());
            }
        }

        save_config_to_store(&self.store, &next)?;
        *self.config.write().await = next.clone();
        self.apply_runtime(&next).await?;
        Ok(self.get_status().await)
    }

    pub async fn rotate_relay_pairing(self: &Arc<Self>) -> Result<CompanionStatus, String> {
        let mut next = self.config.read().await.clone();
        next.relay_room_id = generate_room_id();
        next.lan_key=generate_e2ee_key();
        next.relay_e2ee_key = generate_e2ee_key();
        save_config_to_store(&self.store, &next)?;
        *self.config.write().await = next.clone();
        self.apply_runtime(&next).await?;
        self.diagnostics.info(
            "companion",
            None,
            "已重置 E2EE 配对二维码与房间密钥，旧配对设备已自动失效",
        );
        Ok(self.get_status().await)
    }

    pub async fn rotate_access_token(self: &Arc<Self>) -> Result<CompanionStatus, String> {
        let new_token = generate_access_token();
        let mut next = self.config.read().await.clone();
        next.access_token = new_token.clone();
        save_config_to_store(&self.store, &next)?;
        *self.config.write().await = next;
        *self.shared.access_token.write().await = new_token;
        self.shared.revoke_all_sessions().await;
        self.diagnostics
            .info("companion", None, "已重置移动伴侣访问密钥并吊销全部旧设备会话");
        Ok(self.get_status().await)
    }

    pub async fn revoke_all_sessions(&self) -> CompanionStatus {
        self.shared.revoke_all_sessions().await;
        self.diagnostics
            .info("companion", None, "已一键吊销全部移动伴侣已登录设备");
        self.get_status().await
    }

    pub async fn shutdown(&self) {
        let prev = self.running.lock().await.take();
        if let Some(mut srv) = prev {
            let _ = srv.shutdown_tx.send(true);
            if let Some(t) = srv.tunnel.take() {
                t.stop().await;
            }
            if let Some(r) = srv.relay.take() {
                r.stop().await;
            }
            if let Some(mut s) = srv.sleep_inhibitor.take() {
                s.release().await;
            }
            let _ = srv.task.await;
            self.shared.revoke_all_sessions().await;
            self.diagnostics
                .info("companion", None, "移动伴侣网关已停止");
        }
    }

    async fn apply_runtime(self: &Arc<Self>, cfg: &CompanionConfig) -> Result<(), String> {
        self.shutdown().await;
        *self.last_error.write().await = None;
        if !cfg.enabled {
            return Ok(());
        }

        // 严格只监听本机回环 127.0.0.1，绝不绑定 0.0.0.0
        let addr = SocketAddr::from(([127, 0, 0, 1], cfg.port));
        let listener = match TcpListener::bind(addr).await {
            Ok(l) => l,
            Err(e) => {
                let msg = format!("绑定本地端口 127.0.0.1:{} 失败：{}", cfg.port, e);
                *self.last_error.write().await = Some(msg.clone());
                return Err(msg);
            }
        };

        let app = build_router(self.shared.clone());
        let relay_router = app.clone();
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        if let Err(e) = lan::start(cfg, self.shared.clone(), shutdown_rx.clone()).await {
            *self.last_error.write().await = Some(e.clone());
            return Err(e);
        }
        let diag = self.diagnostics.clone();

        let task = tokio::spawn(async move {
            let server = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                while shutdown_rx.changed().await.is_ok() {
                    if *shutdown_rx.borrow() {
                        break;
                    }
                }
            });
            if let Err(e) = server.await {
                diag.warn("companion", None, format!("伴侣网关 HTTP 服务异常退出：{}", e));
            }
        });

        let tunnel = if cfg.tunnel_enabled {
            if let Some(host) = cfg.tunnel_ssh_host.as_deref() {
                match ReverseTunnelHandle::spawn(
                    host.to_string(),
                    cfg.port,
                    cfg.tunnel_remote_port,
                    self.tunnel_status.clone(),
                    self.diagnostics.clone(),
                ) {
                    Ok(h) => Some(h),
                    Err(e) => {
                        *self.last_error.write().await = Some(e);
                        None
                    }
                }
            } else {
                let mut st = self.tunnel_status.write().await;
                st.state = "error".to_string();
                st.detail = Some("已启用 SSH 反向隧道，但尚未选择 SSH Host 别名".to_string());
                None
            }
        } else {
            let mut st = self.tunnel_status.write().await;
            st.state = "stopped".to_string();
            st.detail = None;
            None
        };

        let relay = if cfg.relay_enabled {
            let bearer = self.shared.access_token.read().await.clone();
            match RelayClientHandle::spawn(
                cfg.relay_url.clone(),
                cfg.relay_room_id.clone(),
                cfg.relay_e2ee_key.clone(),
                bearer,
                relay_router,
                self.shared.manager.clone(),
                self.relay_status.clone(),
                self.diagnostics.clone(),
            ) {
                Ok(h) => Some(h),
                Err(e) => {
                    *self.last_error.write().await = Some(e);
                    None
                }
            }
        } else {
            let mut st = self.relay_status.write().await;
            st.state = "stopped".to_string();
            st.detail = None;
            None
        };

        let sleep_inhibitor = if cfg.prevent_sleep {
            SleepInhibitor::acquire()
        } else {
            None
        };

        *self.running.lock().await = Some(RunningServer {
            port: cfg.port,
            shutdown_tx,
            task,
            tunnel,
            relay,
            sleep_inhibitor,
        });

        self.diagnostics.info(
            "companion",
            None,
            format!("移动伴侣 HTTP 网关已启动：仅监听 127.0.0.1:{}", cfg.port),
        );
        Ok(())
    }
}

fn load_config_from_store(store: &LocalStore) -> CompanionConfig {
    if let Ok(Some(raw)) = store.get_preference(PREF_KEY_COMPANION_CONFIG) {
        if let Ok(mut cfg) = serde_json::from_str::<CompanionConfig>(&raw) {
            if cfg.access_token.trim().is_empty() {
                cfg.access_token = generate_access_token();
            }
            if cfg.port < 1024 {
                cfg.port = 4789;
            }
            if cfg.tunnel_remote_port < 1024 {
                cfg.tunnel_remote_port = 4789;
            }
            if cfg.relay_url.trim().is_empty() {
                cfg.relay_url = DEFAULT_RELAY_URL.to_string();
            }
            if cfg.relay_room_id.trim().len() < 32 {
                cfg.relay_room_id = generate_room_id();
            }
            if cfg.relay_e2ee_key.trim().len() < 32 {
                cfg.relay_e2ee_key = generate_e2ee_key();
            }
            return cfg;
        }
    }
    let default_cfg = CompanionConfig::generate_default();
    let _ = save_config_to_store(store, &default_cfg);
    default_cfg
}

fn save_config_to_store(store: &LocalStore, cfg: &CompanionConfig) -> Result<(), String> {
    let serialized =
        serde_json::to_string(cfg).map_err(|e| format!("序列化伴侣配置失败：{}", e))?;
    store.set_preference(PREF_KEY_COMPANION_CONFIG, &serialized)
}

#[derive(Clone,Copy)]
struct DirectLan(bool);

async fn mobile_filter(State(state):State<Arc<GatewaySharedState>>,params:axum::extract::RawPathParams,mut req:Request,next:Next)->Response {
    // Only a private network peer on the listening socket. A reverse SSH tunnel
    // arrives on loopback and encrypted relay frames have no peer address.
    let lan=req.extensions().get::<ConnectInfo<SocketAddr>>().is_some_and(|info|match info.0.ip().to_canonical(){
        std::net::IpAddr::V4(ip)=>ip.is_private()||ip.is_link_local(),
        std::net::IpAddr::V6(ip)=>ip.is_unique_local()||ip.is_unicast_link_local(),
    });
    req.extensions_mut().insert(DirectLan(lan));
    if let Some((_,id))=params.iter().find(|(k,_)|*k=="env_id"){
        if !state.store.mobile_allowed(id,lan){return json_err(StatusCode::FORBIDDEN,"此环境未开放手机访问");}
    }
    next.run(req).await
}

fn build_router(state: Arc<GatewaySharedState>) -> Router {
    Router::new()
        .route("/", get(serve_pwa_index))
        .route("/manifest.webmanifest", get(serve_manifest))
        .route("/assets/{*file_path}", get(serve_mobile_asset))
        .route("/api/health", get(api_health))
        .route("/api/auth/login", post(api_auth_login))
        .route("/api/auth/logout", post(api_auth_logout))
        .route("/api/auth/me", get(api_auth_me))
        .route("/api/push",post(push::register))
        .route("/api/bootstrap", get(api_bootstrap))
        .route("/api/workflows", get(api_get_workflows).post(api_save_workflows))
        .route("/api/envs/{env_id}/connect", post(api_connect_env))
        .route("/api/envs/{env_id}/disconnect", post(api_disconnect_env))
        .route("/api/envs/{env_id}/projects", post(projects::save_project))
        .route("/api/envs/{env_id}/threads", get(api_list_threads).post(api_start_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}", get(api_read_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}/project", post(api_move_thread_project))
        .route("/api/envs/{env_id}/threads/{thread_id}/fork", post(api_fork_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}/rename", post(api_rename_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}/archive", post(api_archive_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}/compact", post(api_compact_thread))
        .route("/api/envs/{env_id}/threads/{thread_id}/turn", post(api_send_turn))
        .route(
            "/api/envs/{env_id}/threads/{thread_id}/queue/remove",
            post(api_remove_queued_turn),
        )
        .route(
            "/api/envs/{env_id}/threads/{thread_id}/queue/send-now",
            post(api_send_queued_turn_now),
        )
        .route(
            "/api/envs/{env_id}/threads/{thread_id}/interrupt",
            post(api_interrupt_turn),
        )
        .route("/api/envs/{env_id}/approvals/respond", post(api_respond_approval))
        .route("/api/envs/{env_id}/git", get(api_git_inspect))
        .route("/api/envs/{env_id}/file", get(api_read_file))
        .route("/api/envs/{env_id}/file/raw", get(api_read_file_raw))
        .route("/api/envs/{env_id}/task-log", get(api_tail_task_log))
        .route("/api/envs/{env_id}/subagent", get(api_inspect_subagent))
        .route("/api/envs/{env_id}/files/search", get(api_fuzzy_search_files))
        .route("/api/envs/{env_id}/rate-limits", get(api_rate_limits))
        .route("/api/ws", get(api_ws_upgrade))
        .layer(middleware::from_fn_with_state(state.clone(), mobile_filter))
        .layer(middleware::from_fn(tauri_origin_cors_middleware))
        .with_state(state)
}

/// 严格 CORS 中间件：
/// 仅放行 Tauri 2 原生移动 App 专属 Origin（tauri://localhost / http(s)://tauri.localhost），
/// 严禁向任意第三方网页开放 Access-Control-Allow-Origin: *。
async fn tauri_origin_cors_middleware(req: Request, next: Next) -> Response {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let allowed_origin = origin.as_deref().filter(|o| {
        *o == "tauri://localhost"
            || *o == "http://tauri.localhost"
            || *o == "https://tauri.localhost"
    });

    if req.method() == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        if let Some(orig) = allowed_origin {
            apply_cors_headers(resp.headers_mut(), orig);
        }
        return with_security_headers(resp);
    }

    let mut resp = next.run(req).await;
    if let Some(orig) = allowed_origin {
        apply_cors_headers(resp.headers_mut(), orig);
    }
    resp
}

fn apply_cors_headers(headers: &mut HeaderMap, origin: &str) {
    if let Ok(hv) = HeaderValue::from_str(origin) {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, hv);
    }
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static(
            "Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret",
        ),
    );
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
}

fn with_security_headers(mut resp: Response) -> Response {
    let h = resp.headers_mut();
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    resp
}

fn json_err(status: StatusCode, msg: impl Into<String>) -> Response {
    with_security_headers((status, Json(json!({ "error": msg.into() }))).into_response())
}

fn json_ok(val: Value) -> Response {
    let mut resp = (StatusCode::OK, Json(val)).into_response();
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    with_security_headers(resp)
}

fn extract_client_key(headers: &HeaderMap, addr: SocketAddr) -> String {
    if let Some(cf_ip) = headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()) {
        return cf_ip.trim().to_string();
    }
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff.split(',').next() {
            return first.trim().to_string();
        }
    }
    addr.ip().to_string()
}

fn is_https_request(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

fn mime_for_path(path: &str) -> &'static str {
    if path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if path.ends_with(".js") || path.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if path.ends_with(".svg") {
        "image/svg+xml; charset=utf-8"
    } else if path.ends_with(".png") {
        "image/png"
    } else if path.ends_with(".woff2") {
        "font/woff2"
    } else if path.ends_with(".woff") {
        "font/woff"
    } else if path.ends_with(".ttf") {
        "font/ttf"
    } else if path.ends_with(".webmanifest") || path.ends_with(".json") {
        "application/manifest+json; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

async fn serve_pwa_index() -> Response {
    let html = MOBILE_DIST_DIR
        .get_file("index.html")
        .or_else(|| MOBILE_DIST_DIR.get_file("mobile.html"))
        .and_then(|f| f.contents_utf8())
        .unwrap_or("<!doctype html><html><body>FeatherCode Mobile UI 未构建，请先执行 pnpm build:mobile</body></html>");
    let mut resp = Html(html.to_string()).into_response();
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    with_security_headers(resp)
}

async fn serve_manifest() -> Response {
    if let Some(file) = MOBILE_DIST_DIR.get_file("manifest.webmanifest") {
        let mut resp = (StatusCode::OK, file.contents()).into_response();
        resp.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/manifest+json; charset=utf-8"),
        );
        return with_security_headers(resp);
    }
    json_err(StatusCode::NOT_FOUND, "manifest not found")
}

async fn serve_mobile_asset(Path(file_path): Path<String>) -> Response {
    // 严格防止路径穿越，仅允许从内嵌 dist-mobile/assets 读取静态资源
    if file_path.contains("..") || file_path.starts_with('/') {
        return json_err(StatusCode::BAD_REQUEST, "非法资源路径");
    }
    let rel = format!("assets/{}", file_path);
    match MOBILE_DIST_DIR.get_file(&rel) {
        Some(file) => {
            let mut resp = (StatusCode::OK, file.contents()).into_response();
            resp.headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime_for_path(&rel)));
            let cache_val = if rel.ends_with(".png") || rel.ends_with(".svg") {
                "public, max-age=86400"
            } else {
                "public, max-age=31536000, immutable"
            };
            resp.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_val));
            with_security_headers(resp)
        }
        None => json_err(StatusCode::NOT_FOUND, "资源不存在"),
    }
}

async fn api_health() -> Response {
    json_ok(json!({
        "ok": true,
        "service": "feathercode-companion",
        "version": env!("CARGO_PKG_VERSION")
    }))
}

#[derive(Deserialize)]
struct LoginBody {
    token: String,
}

async fn api_auth_login(
    State(state): State<Arc<GatewaySharedState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<LoginBody>,
) -> Response {
    let client_key = extract_client_key(&headers, addr);
    if let Err(wait_secs) = state.check_rate_limit(&client_key).await {
        return json_err(
            StatusCode::TOO_MANY_REQUESTS,
            format!("尝试次数过多，请 {} 秒后再试", wait_secs),
        );
    }

    let expected = state.access_token.read().await.clone();
    if !constant_time_eq(body.token.trim(), &expected) {
        state.record_login_failure(&client_key).await;
        state
            .diagnostics
            .warn("companion", None, format!("移动伴侣登录失败（来源 {}）", client_key));
        return json_err(StatusCode::UNAUTHORIZED, "配对访问密钥不正确");
    }

    state.clear_login_failure(&client_key).await;
    let sid = state.create_session().await;
    state
        .diagnostics
        .info("companion", None, format!("新移动设备已配对登录（来源 {}）", client_key));

    let secure_attr = if is_https_request(&headers) {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{}={}; HttpOnly; SameSite=Strict; Path=/; Max-Age={}{}",
        SESSION_COOKIE_NAME, sid, SESSION_TTL_SECS, secure_attr
    );

    let mut resp = json_ok(json!({
        "ok": true,
        "sessionToken": sid
    }));
    if let Ok(hv) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

async fn api_auth_logout(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
) -> Response {
    if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix(&format!("{}=", SESSION_COOKIE_NAME)) {
                state.sessions.write().await.remove(val.trim());
            }
        }
    }
    let mut resp = json_ok(json!({ "ok": true }));
    if let Ok(hv) = HeaderValue::from_str(&format!(
        "{}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        SESSION_COOKIE_NAME
    )) {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

async fn api_auth_me(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    json_ok(json!({ "authenticated": true }))
}

async fn api_bootstrap(
    axum::Extension(DirectLan(lan)):axum::Extension<DirectLan>,
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let mut profiles = match state.store.list_env_profiles() {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    profiles.retain(|p|!p.options.desktop_only && (!p.options.lan_only||lan));
    let mut snapshots: HashMap<String, EnvConnectionSnapshot> = HashMap::new();
    let mut projects_by_env: HashMap<String, Value> = HashMap::new();
    for p in &profiles {
        if let Some(snap) = state.manager.get_snapshot(&p.id).await {
            snapshots.insert(p.id.clone(), snap);
        }
        if let Ok(projects) = state.store.list_projects(&p.id) {
            projects_by_env.insert(p.id.clone(), json!(projects));
        }
    }
    let mut pending_approvals = state.manager.list_pending_approvals().await;
    pending_approvals.retain(|a| profiles.iter().any(|p| p.id==a.env_id));
    let visible_env_ids: std::collections::HashSet<String> =
        profiles.iter().map(|p| p.id.clone()).collect();
    let queued_by_thread = state
        .manager
        .list_all_queued_views(Some(&visible_env_ids))
        .await;
    json_ok(json!({
        "profiles": profiles,
        "snapshots": snapshots,
        "projectsByEnv": projects_by_env,
        "queuedByThread": queued_by_thread,
        "supportsProjectManagement": true,
        "supportsThreadMove": true,
        "supportsThreadQueue": true,
        "supportsThreadControl": true,
        "pendingApprovals": pending_approvals,
    }))
}

async fn api_connect_env(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let profile = match state.store.get_env_profile(&env_id) {
        Ok(Some(p)) => p,
        Ok(None) => return json_err(StatusCode::NOT_FOUND, "未找到指定的环境配置"),
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    match state.manager.connect_env(&profile).await {
        Ok(snap) => json_ok(json!(snap)),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

async fn api_disconnect_env(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    state.manager.disconnect_env(&env_id).await;
    json_ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct ThreadListQuery {
    cwd: Option<String>,
    search: Option<String>,
    limit: Option<u32>,
}

async fn api_list_threads(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<ThreadListQuery>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let mut params = serde_json::Map::new();
    params.insert("limit".to_string(), json!(q.limit.unwrap_or(80)));
    params.insert("sortKey".to_string(), json!("updated_at"));
    params.insert("sortDirection".to_string(), json!("desc"));
    if let Some(cwd) = q.cwd.filter(|s| !s.trim().is_empty()) {
        params.insert("cwd".to_string(), json!(cwd));
    }
    if let Some(search) = q.search.filter(|s| !s.trim().is_empty()) {
        params.insert("searchTerm".to_string(), json!(search));
    }
    match state
        .manager
        .list_threads_unified(&env_id, Value::Object(params))
        .await
    {
        Ok(mut val) => {
            if let Ok(metas) = state.store.list_thread_meta(&env_id) {
                let labels: HashMap<String, String> = metas
                    .into_iter()
                    .filter_map(|m| m.custom_label.filter(|l| !l.trim().is_empty()).map(|l| (m.thread_id, l)))
                    .collect();
                if !labels.is_empty() {
                    if let Some(arr) = val.get_mut("data").and_then(|d| d.as_array_mut()) {
                        for item in arr.iter_mut() {
                            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                                if let Some(label) = labels.get(id) {
                                    item["name"] = json!(label);
                                }
                            }
                        }
                    }
                }
            }
            json_ok(val)
        }
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
struct ReadThreadQuery {
    tail: Option<usize>,
    compact: Option<bool>,
}

fn truncate_middle_text(s: &str, max_chars: usize) -> String {
    let total = s.chars().count();
    if total <= max_chars {
        return s.to_string();
    }
    let head_len = (max_chars * 55) / 100;
    let tail_len = max_chars.saturating_sub(head_len);
    let head: String = s.chars().take(head_len).collect();
    let tail: String = s
        .chars()
        .skip(total.saturating_sub(tail_len))
        .collect();
    format!(
        "{}\n\n…（移动端已折叠中间 {} 字符，完整日志可在 Mac 端查看）…\n\n{}",
        head,
        total.saturating_sub(head_len + tail_len),
        tail
    )
}

/// 移动端轻量瘦身与分页：
/// - `tail`：仅返回最后 N 轮对话，返回 `mobilePagination` 元数据按需加载更早轮次；
/// - `compact`：精准瘦身巨型工具字段（`commandExecution.command` / `commandActions` /
///   `aggregatedOutput` / `mcpToolCall.result` / `mcpToolCall.arguments` / 超大 `diff`），
///   完整保留所有用户提问、模型答复与推理摘要，确保 20MB+ 超长会话也能在 5G 下秒开。
fn compact_thread_response_for_mobile(
    mut val: Value,
    tail: Option<usize>,
    compact: bool,
) -> Value {
    let mut total_turns = 0usize;
    let mut returned_turns = 0usize;

    if let Some(turns_arr) = val
        .get_mut("thread")
        .and_then(|t| t.get_mut("turns"))
        .and_then(|t| t.as_array_mut())
    {
        total_turns = turns_arr.len();
        if let Some(limit) = tail.filter(|&n| n > 0 && turns_arr.len() > n) {
            let drain_count = turns_arr.len() - limit;
            turns_arr.drain(0..drain_count);
        }
        returned_turns = turns_arr.len();

        if compact {
            for turn in turns_arr.iter_mut() {
                if let Some(diff_val) = turn.get_mut("turnDiff") {
                    if let Some(s) = diff_val.as_str() {
                        if s.len() > 14_000 {
                            *diff_val = json!(truncate_middle_text(s, 12_000));
                        }
                    }
                }
                if let Some(items) = turn.get_mut("items").and_then(|i| i.as_array_mut()) {
                    for item in items.iter_mut() {
                        let item_type = item
                            .get("type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();

                        if item_type == "commandExecution" {
                            if let Some(cmd) = item.get_mut("command") {
                                if let Some(s) = cmd.as_str() {
                                    if s.len() > 600 {
                                        *cmd = json!(truncate_middle_text(s, 520));
                                    }
                                }
                            }
                            if let Some(actions) =
                                item.get_mut("commandActions").and_then(|a| a.as_array_mut())
                            {
                                // 移动端聚合展示仅需 type / path / name / 简短 command
                                for act in actions.iter_mut() {
                                    if let Some(cmd) = act.get_mut("command") {
                                        if let Some(s) = cmd.as_str() {
                                            if s.len() > 160 {
                                                let preview: String = s.chars().take(160).collect();
                                                *cmd = json!(format!("{}…", preview));
                                            }
                                        }
                                    }
                                }
                            }
                            if let Some(out) = item.get_mut("aggregatedOutput") {
                                if let Some(s) = out.as_str() {
                                    if s.len() > 1_200 {
                                        *out = json!(truncate_middle_text(s, 1_000));
                                    }
                                }
                            }
                        }

                        if let Some(changes) =
                            item.get_mut("changes").and_then(|c| c.as_array_mut())
                        {
                            for ch in changes.iter_mut() {
                                if let Some(d) = ch.get_mut("diff") {
                                    if let Some(s) = d.as_str() {
                                        if s.len() > 10_000 {
                                            *d = json!(truncate_middle_text(s, 8_000));
                                        }
                                    }
                                }
                            }
                        }

                        if item_type == "mcpToolCall" {
                            // 移动端工具详情页不渲染巨型原始 MCP result，仅保留简短摘要或移除
                            if let Some(obj) = item.as_object_mut() {
                                obj.remove("result");
                            }
                            if let Some(args_val) = item.get_mut("arguments") {
                                let serialized =
                                    serde_json::to_string(args_val).unwrap_or_default();
                                if serialized.len() > 420 {
                                    *args_val = json!(truncate_middle_text(&serialized, 360));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "mobilePagination".to_string(),
            json!({
                "totalTurns": total_turns,
                "returnedTurns": returned_turns,
                "hasMore": returned_turns < total_turns
            }),
        );
    }
    val
}

#[derive(Deserialize)]
struct MoveThreadBody {
    cwd: String,
}

async fn api_move_thread_project(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<MoveThreadBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state.manager.move_thread_project(&env_id, &thread_id, &body.cwd).await {
        Ok(()) => json_ok(json!({ "ok": true })),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_read_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Query(query): Query<ReadThreadQuery>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state
        .manager
        .read_thread_unified(&env_id, &thread_id, true)
        .await
    {
        Ok(mut val) => {
            if let Ok(metas) = state.store.list_thread_meta(&env_id) {
                if let Some(label) = metas
                    .into_iter()
                    .find(|m| m.thread_id == thread_id)
                    .and_then(|m| m.custom_label)
                    .filter(|l| !l.trim().is_empty())
                {
                    if let Some(thread_obj) = val.get_mut("thread").and_then(|t| t.as_object_mut()) {
                        thread_obj.insert("name".to_string(), json!(label));
                    }
                }
            }
            let compact = query.compact.unwrap_or(false);
            let mut out = if compact || query.tail.is_some() {
                compact_thread_response_for_mobile(val, query.tail, compact)
            } else {
                val
            };
            let queued = state.manager.list_queued_views(&env_id, &thread_id).await;
            if let Some(obj) = out.as_object_mut() {
                obj.insert("queuedMessages".to_string(), json!(queued));
            }
            json_ok(out)
        }
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartThreadBody {
    cwd: Option<String>,
    model: Option<String>,
}

async fn api_start_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Json(body): Json<StartThreadBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let cwd = match body.cwd.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => match validate_safe_path(p) {
            Ok(s) => Some(s),
            Err(e) => return json_err(StatusCode::BAD_REQUEST, e.to_string()),
        },
        None => None,
    };
    let mut codex_params = serde_json::Map::new();
    if let Some(ref c) = cwd {
        codex_params.insert("cwd".to_string(), json!(c));
    }
    if let Some(ref m) = body.model {
        codex_params.insert("model".to_string(), json!(m));
    }
    match state
        .manager
        .start_thread_unified(&env_id, cwd, body.model, Value::Object(codex_params))
        .await
    {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ForkThreadBody {
    last_turn_id: Option<String>,
    cwd: Option<String>,
    model: Option<String>,
}

async fn api_fork_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<ForkThreadBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let cwd = match body.cwd.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => match validate_safe_path(p) {
            Ok(s) => Some(s),
            Err(e) => return json_err(StatusCode::BAD_REQUEST, e.to_string()),
        },
        None => None,
    };
    let mut params = serde_json::Map::new();
    if let Some(c) = cwd {
        params.insert("cwd".to_string(), json!(c));
    }
    if let Some(m) = body.model.filter(|s| !s.trim().is_empty()) {
        params.insert("model".to_string(), json!(m));
    }
    match state
        .manager
        .fork_thread_unified(&env_id, &thread_id, body.last_turn_id.as_deref(), params)
        .await
    {
        Ok(val) if body.last_turn_id.is_some() => {
            json_ok(compact_thread_response_for_mobile(val, Some(12), true))
        }
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendTurnBody {
    #[serde(default)]
    text: String,
    cwd: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    active_turn_id: Option<String>,
    mode: Option<String>,
    approval_policy: Option<String>,
    sandbox_mode: Option<String>,
    images: Option<Vec<String>>,
    is_new_chat: Option<bool>,
}

fn build_companion_sandbox_policy(mode: Option<&str>, cwd: Option<&str>) -> Result<Option<Value>, String> {
    match mode.unwrap_or("default") {
        "" | "default" => Ok(None),
        "read-only" => Ok(Some(json!({ "type": "readOnly" }))),
        "workspace-write" => Ok(Some(json!({
            "type": "workspaceWrite",
            "writableRoots": cwd.map(|c| vec![c]).unwrap_or_default(),
            "networkAccess": false,
        }))),
        "danger-full-access" => Ok(Some(json!({ "type": "dangerFullAccess" }))),
        other => Err(format!("不支持的沙箱模式：{}", other)),
    }
}

fn build_turn_input_items(text: &str, images: &[String]) -> Result<Vec<Value>, String> {
    let trimmed = text.trim();
    let mut input: Vec<Value> = Vec::new();
    if !trimmed.is_empty() {
        input.push(json!({ "type": "text", "text": trimmed }));
    }
    if images.len() > 8 {
        return Err("单次最多附带 8 张图片".to_string());
    }
    for url in images {
        let u = url.trim();
        if !u.starts_with("data:image/") || u.len() > 14_000_000 {
            return Err("仅支持 10MB 以内的图片附件".to_string());
        }
        input.push(json!({ "type": "image", "url": u }));
    }
    if input.is_empty() {
        return Err("消息内容不能为空".to_string());
    }
    Ok(input)
}

async fn dispatch_turn_start(
    state: &Arc<GatewaySharedState>,
    env_id: &str,
    thread_id: &str,
    text: &str,
    images: &[String],
    cwd: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    approval_policy: Option<String>,
    sandbox_mode: Option<String>,
    is_new_chat: bool,
) -> Result<Value, String> {
    let input = build_turn_input_items(text, images)?;
    let safe_cwd = match cwd.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => Some(validate_safe_path(p).map_err(|e| e.to_string())?),
        None => None,
    };
    let sandbox_policy =
        build_companion_sandbox_policy(sandbox_mode.as_deref(), safe_cwd.as_deref())?;

    let mut codex_params = serde_json::Map::new();
    codex_params.insert("threadId".to_string(), json!(thread_id));
    codex_params.insert("input".to_string(), json!(input));
    if let Some(c) = safe_cwd {
        codex_params.insert("cwd".to_string(), json!(c));
    }
    if let Some(ref m) = model {
        codex_params.insert("model".to_string(), json!(m));
    }
    if let Some(eff) = effort {
        codex_params.insert("effort".to_string(), json!(eff));
    }
    if let Some(policy) = approval_policy
        .as_deref()
        .filter(|p| !p.is_empty() && *p != "default")
    {
        codex_params.insert("approvalPolicy".to_string(), json!(policy));
    }
    if let Some(sp) = sandbox_policy {
        codex_params.insert("sandboxPolicy".to_string(), sp);
    }

    let val = state
        .manager
        .start_turn_unified(
            env_id,
            thread_id,
            input,
            model,
            Value::Object(codex_params),
        )
        .await?;

    if is_new_chat && !text.trim().is_empty() {
        let state_bg = state.clone();
        let env_bg = env_id.to_string();
        let tid_bg = thread_id.to_string();
        let first_text = text.trim().to_string();
        tokio::spawn(async move {
            let Ok(Some(profile)) = state_bg.store.get_env_profile(&env_bg) else {
                return;
            };
            let kind_key = match profile.agent_kind {
                crate::storage::AgentKind::Codex => "codex",
                crate::storage::AgentKind::Agy => "agy",
                _ => return,
            };
            if let Ok(Some(raw_prefs)) = state_bg.store.get_preference("ui_preferences") {
                if let Ok(parsed) = serde_json::from_str::<Value>(&raw_prefs) {
                    if parsed.pointer(&format!("/titleModels/{}", kind_key)) == Some(&json!(false)) {
                        return;
                    }
                }
            }
            if let Ok(metas) = state_bg.store.list_thread_meta(&env_bg) {
                if metas
                    .iter()
                    .any(|m| m.thread_id == tid_bg && m.custom_label.as_deref().is_some_and(|l| !l.trim().is_empty()))
                {
                    return;
                }
            }
            let Some(snap) = state_bg.manager.get_snapshot(&env_bg).await else {
                return;
            };
            let Some((model, effort)) =
                crate::commands::title::select_title_model(profile.agent_kind, &snap.models)
            else {
                return;
            };
            if let Ok(title) = crate::commands::title::summarize_title_inner(
                &state_bg.manager,
                &state_bg.diagnostics,
                &env_bg,
                &model,
                &effort,
                &first_text,
            )
            .await
            {
                let existing = state_bg
                    .store
                    .list_thread_meta(&env_bg)
                    .ok()
                    .and_then(|v| v.into_iter().find(|m| m.thread_id == tid_bg));
                if existing
                    .as_ref()
                    .and_then(|m| m.custom_label.as_deref())
                    .is_some_and(|l| !l.trim().is_empty())
                {
                    return;
                }
                let meta = crate::storage::ThreadLocalMeta {
                    env_id: env_bg.clone(),
                    thread_id: tid_bg.clone(),
                    pinned: existing.as_ref().map(|m| m.pinned).unwrap_or(false),
                    unread_completed: existing.as_ref().map(|m| m.unread_completed).unwrap_or(false),
                    draft: existing.as_ref().map(|m| m.draft.clone()).unwrap_or_default(),
                    custom_label: Some(title.clone()),
                    updated_at: Utc::now().timestamp(),
                };
                let _ = state_bg.store.upsert_thread_meta(&meta);
                state_bg
                    .manager
                    .emit_notification(
                        &env_bg,
                        "thread/name/updated",
                        json!({ "threadId": tid_bg, "threadName": title }),
                    )
                    .await;
            }
        });
    }

    Ok(val)
}

async fn api_send_turn(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<SendTurnBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let images = body.images.unwrap_or_default();
    let input = match build_turn_input_items(&body.text, &images) {
        Ok(i) => i,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };

    if let Some(policy) = body.approval_policy.as_deref() {
        if !matches!(policy, "" | "default" | "on-request" | "never") {
            return json_err(StatusCode::BAD_REQUEST, "不支持的审批策略");
        }
    }

    let safe_cwd = match body.cwd.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => match validate_safe_path(p) {
            Ok(s) => Some(s),
            Err(e) => return json_err(StatusCode::BAD_REQUEST, e.to_string()),
        },
        None => None,
    };
    let sandbox_policy =
        match build_companion_sandbox_policy(body.sandbox_mode.as_deref(), safe_cwd.as_deref()) {
            Ok(p) => p,
            Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
        };
    let approval_policy_val = body
        .approval_policy
        .as_deref()
        .filter(|p| !p.is_empty() && *p != "default")
        .map(|p| json!(p));

    let mode = body.mode.as_deref().unwrap_or("auto");
    let agent_kind = state
        .manager
        .get_agent_kind(&env_id)
        .await
        .unwrap_or(crate::storage::AgentKind::Codex);
    let is_codex = agent_kind == crate::storage::AgentKind::Codex;
    let is_generic_acp = agent_kind == crate::storage::AgentKind::Acp;

    let make_queue_entry = || QueuedTurnEntry {
        id: format!("q-{}", Uuid::new_v4().simple()),
        text: body.text.trim().to_string(),
        input: input.clone(),
        image_count: images.len(),
        cwd: safe_cwd.clone(),
        model: body.model.clone(),
        effort: body.effort.clone(),
        service_tier: None,
        approval_policy: approval_policy_val.clone(),
        sandbox_policy: sandbox_policy.clone(),
        created_at: Utc::now().timestamp_millis(),
    };

    // 检查真实运行态（优先查宿主活跃轮次，避免手机端状态滞后导致误判）
    let active_turn_id = if !is_codex {
        state.manager.active_turn_id(&env_id, &thread_id).await
    } else {
        body.active_turn_id
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };

    // 显式要求排队（或运行中）
    if mode == "queue" {
        let is_running = active_turn_id.is_some()
            || (is_codex && state.manager.active_turn_id(&env_id, &thread_id).await.is_some());
        if is_running {
            let (item, queue) = state
                .manager
                .enqueue_turn(&env_id, &thread_id, make_queue_entry())
                .await;
            return json_ok(json!({
                "queued": true,
                "reason": "queued",
                "queueItem": item,
                "queue": queue,
            }));
        }
    }

    if let Some(expected_turn_id) = active_turn_id {
        if is_generic_acp {
            let (item, queue) = state
                .manager
                .enqueue_turn(&env_id, &thread_id, make_queue_entry())
                .await;
            return json_ok(json!({
                "queued": true,
                "reason": "acp_running",
                "queueItem": item,
                "queue": queue,
            }));
        }

        // Codex 与 AGY 均支持运行中实时追加（Codex 走 turn/steer，AGY 走原生 steered session/prompt）
        if let Ok(mut val) = state
            .manager
            .steer_turn_unified(&env_id, &thread_id, &expected_turn_id, input.clone())
            .await
        {
            if let Some(obj) = val.as_object_mut() {
                obj.insert("steered".to_string(), json!(true));
            }
            return json_ok(val);
        }

        // steer 失败：核查最新活跃轮次，若 turnId 变化重试一次，若仍运行则自动降级排队
        if let Some(latest_turn_id) = state.manager.active_turn_id(&env_id, &thread_id).await {
            if latest_turn_id != expected_turn_id {
                if let Ok(mut val) = state
                    .manager
                    .steer_turn_unified(&env_id, &thread_id, &latest_turn_id, input.clone())
                    .await
                {
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("steered".to_string(), json!(true));
                    }
                    return json_ok(val);
                }
            }
            let (item, queue) = state
                .manager
                .enqueue_turn(&env_id, &thread_id, make_queue_entry())
                .await;
            return json_ok(json!({
                "queued": true,
                "reason": "steer_fallback",
                "queueItem": item,
                "queue": queue,
            }));
        }
        // 最新快照确认上一轮已结束：自然落入下方直接发送
    }

    match dispatch_turn_start(
        &state,
        &env_id,
        &thread_id,
        &body.text,
        &images,
        safe_cwd.clone(),
        body.model.clone(),
        body.effort.clone(),
        body.approval_policy.clone(),
        body.sandbox_mode.clone(),
        body.is_new_chat == Some(true),
    )
    .await
    {
        Ok(val) => json_ok(val),
        Err(e) if is_already_running_error(&e) => {
            // 并发竞争兜底：绝不报错丢消息，自动进入宿主发送队列
            let (item, queue) = state
                .manager
                .enqueue_turn(&env_id, &thread_id, make_queue_entry())
                .await;
            json_ok(json!({
                "queued": true,
                "reason": "race_fallback",
                "queueItem": item,
                "queue": queue,
            }))
        }
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueueItemIdBody {
    id: String,
    #[serde(default)]
    interrupt: bool,
}

async fn api_remove_queued_turn(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<QueueItemIdBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let (_, queue) = state
        .manager
        .remove_queued_turn(&env_id, &thread_id, &body.id)
        .await;
    json_ok(json!({ "ok": true, "queue": queue }))
}

async fn api_send_queued_turn_now(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<QueueItemIdBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state
        .manager
        .send_queued_turn_now(&env_id, &thread_id, &body.id, body.interrupt)
        .await
    {
        Ok(val) => json_ok(val),
        Err(e) if e.contains("未找到") => json_err(StatusCode::NOT_FOUND, e),
        Err(e) if e.contains("仍在运行") => json_err(StatusCode::CONFLICT, e),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameThreadBody {
    name: String,
}

async fn api_rename_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<RenameThreadBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let name = body.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return json_err(StatusCode::BAD_REQUEST, "会话名称需为 1-120 个字符");
    }
    let is_codex = state
        .manager
        .get_agent_kind(&env_id)
        .await
        .map(|k| k == crate::storage::AgentKind::Codex)
        .unwrap_or(false);
    if is_codex {
        let _ = state
            .manager
            .rpc_call(
                &env_id,
                "thread/name/set",
                Some(json!({ "threadId": thread_id, "name": name })),
                15,
            )
            .await;
    }
    let existing = state
        .store
        .list_thread_meta(&env_id)
        .ok()
        .and_then(|v| v.into_iter().find(|m| m.thread_id == thread_id));
    let meta = crate::storage::ThreadLocalMeta {
        env_id: env_id.clone(),
        thread_id: thread_id.clone(),
        pinned: existing.as_ref().map(|m| m.pinned).unwrap_or(false),
        unread_completed: existing.as_ref().map(|m| m.unread_completed).unwrap_or(false),
        draft: existing.as_ref().map(|m| m.draft.clone()).unwrap_or_default(),
        custom_label: Some(name.to_string()),
        updated_at: Utc::now().timestamp(),
    };
    if let Err(e) = state.store.upsert_thread_meta(&meta) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    state
        .manager
        .emit_notification(
            &env_id,
            "thread/name/updated",
            json!({ "threadId": thread_id, "threadName": name }),
        )
        .await;
    json_ok(json!({ "ok": true, "name": name }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveThreadBody {
    #[serde(default = "default_true")]
    archived: bool,
}

fn default_true() -> bool {
    true
}

async fn api_archive_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<ArchiveThreadBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let is_codex = state
        .manager
        .get_agent_kind(&env_id)
        .await
        .map(|k| k == crate::storage::AgentKind::Codex)
        .unwrap_or(false);
    if is_codex {
        let method = if body.archived {
            "thread/archive"
        } else {
            "thread/unarchive"
        };
        if let Err(err) = state
            .manager
            .rpc_call(&env_id, method, Some(json!({ "threadId": thread_id })), 15)
            .await
        {
            let lower = err.to_ascii_lowercase();
            if !(lower.contains("rollout")
                || lower.contains("not found")
                || lower.contains("no such file")
                || lower.contains("does not exist")
                || lower.contains("not persisted"))
            {
                return json_err(StatusCode::BAD_GATEWAY, err);
            }
        }
    }
    if body.archived {
        state
            .manager
            .emit_notification(&env_id, "thread/archived", json!({ "threadId": thread_id }))
            .await;
    }
    json_ok(json!({ "ok": true, "archived": body.archived }))
}

async fn api_compact_thread(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let is_codex = state
        .manager
        .get_agent_kind(&env_id)
        .await
        .map(|k| k == crate::storage::AgentKind::Codex)
        .unwrap_or(false);
    if !is_codex {
        return json_err(StatusCode::BAD_REQUEST, "当前环境暂不支持上下文压缩");
    }
    match state
        .manager
        .rpc_call(
            &env_id,
            "thread/compact/start",
            Some(json!({ "threadId": thread_id })),
            30,
        )
        .await
    {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FuzzySearchQuery {
    workspace_root: String,
    #[serde(default)]
    query: String,
}

async fn api_fuzzy_search_files(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<FuzzySearchQuery>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match fuzzy_search_workspace_inner(&state.manager, &env_id, &q.workspace_root, &q.query).await {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

const PREF_KEY_WORKFLOW_LIST: &str = "workflow.library.v1";
const PREF_KEY_WORKFLOW_BOARDS: &str = "workflow.boards.v1";

fn visible_env_ids_for_mobile(store: &LocalStore, lan: bool) -> std::collections::HashSet<String> {
    store
        .list_env_profiles()
        .unwrap_or_default()
        .into_iter()
        .filter(|p| !p.options.desktop_only && (!p.options.lan_only || lan))
        .map(|p| p.id)
        .collect()
}

fn flow_visible_to_mobile(flow: &Value, visible_envs: &std::collections::HashSet<String>) -> bool {
    flow.get("steps")
        .and_then(|s| s.as_array())
        .map(|steps| {
            steps.iter().all(|step| {
                let env = step.get("env").and_then(|v| v.as_str()).unwrap_or("");
                env == "web" || env == "human" || visible_envs.contains(env)
            })
        })
        .unwrap_or(true)
}

async fn api_get_workflows(
    axum::Extension(DirectLan(lan)): axum::Extension<DirectLan>,
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let visible = visible_env_ids_for_mobile(&state.store, lan);
    let boards: Vec<Value> = state
        .store
        .get_preference(PREF_KEY_WORKFLOW_BOARDS)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<Value>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|b| {
            b.get("env")
                .and_then(|v| v.as_str())
                .map(|e| visible.contains(e))
                .unwrap_or(false)
        })
        .collect();
    let list: Vec<Value> = state
        .store
        .get_preference(PREF_KEY_WORKFLOW_LIST)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<Value>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|f| flow_visible_to_mobile(f, &visible))
        .collect();
    json_ok(json!({ "boards": boards, "list": list }))
}

#[derive(Deserialize)]
struct SaveWorkflowsBody {
    boards: Option<Vec<Value>>,
    list: Option<Vec<Value>>,
}

async fn api_save_workflows(
    axum::Extension(DirectLan(lan)): axum::Extension<DirectLan>,
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Json(body): Json<SaveWorkflowsBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let visible = visible_env_ids_for_mobile(&state.store, lan);

    if let Some(incoming_boards) = body.boards {
        let mut hidden: Vec<Value> = state
            .store
            .get_preference(PREF_KEY_WORKFLOW_BOARDS)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<Vec<Value>>(&raw).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|b| {
                !b.get("env")
                    .and_then(|v| v.as_str())
                    .map(|e| visible.contains(e))
                    .unwrap_or(false)
            })
            .collect();
        for b in incoming_boards {
            if b.get("env").and_then(|v| v.as_str()).is_some_and(|e| visible.contains(e)) {
                hidden.push(b);
            }
        }
        if let Ok(serialized) = serde_json::to_string(&hidden) {
            let _ = state.store.set_preference(PREF_KEY_WORKFLOW_BOARDS, &serialized);
        }
    }

    if let Some(incoming_list) = body.list {
        let mut hidden: Vec<Value> = state
            .store
            .get_preference(PREF_KEY_WORKFLOW_LIST)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<Vec<Value>>(&raw).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|f| !flow_visible_to_mobile(f, &visible))
            .collect();
        for f in incoming_list {
            if flow_visible_to_mobile(&f, &visible) {
                hidden.push(f);
            }
        }
        if let Ok(serialized) = serde_json::to_string(&hidden) {
            let _ = state.store.set_preference(PREF_KEY_WORKFLOW_LIST, &serialized);
        }
    }

    json_ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InterruptBody {
    #[serde(default)]
    turn_id: Option<String>,
}

async fn api_interrupt_turn(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path((env_id, thread_id)): Path<(String, String)>,
    Json(body): Json<InterruptBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let resolved_turn_id = match body.turn_id.filter(|s| !s.trim().is_empty()) {
        Some(tid) => tid,
        None => state
            .manager
            .active_turn_id(&env_id, &thread_id)
            .await
            .unwrap_or_default(),
    };
    match state
        .manager
        .interrupt_turn_unified(&env_id, &thread_id, &resolved_turn_id)
        .await
    {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RespondApprovalBody {
    request_id: Value,
    result: Value,
}

async fn api_respond_approval(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Json(body): Json<RespondApprovalBody>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state
        .manager
        .respond_server_request(&env_id, body.request_id, body.result)
        .await
    {
        Ok(()) => json_ok(json!({ "ok": true })),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
struct GitQuery {
    cwd: String,
}

async fn api_git_inspect(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<GitQuery>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let safe_cwd = match validate_safe_path(&q.cwd) {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e.to_string()),
    };
    match inspect_git_workspace(&state.manager, &env_id, &safe_cwd).await {
        Ok(val) => json_ok(json!(val)),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FilePreviewQuery {
    workspace_root: Option<String>,
    path: String,
    session_id: Option<String>,
    token: Option<String>,
}

async fn api_read_file(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<FilePreviewQuery>,
) -> Response {
    if !state.verify_auth(&headers, q.token.as_deref()).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let root = q.workspace_root.as_deref().unwrap_or("/");
    match crate::commands::read_workspace_preview_with_session(
        &state.manager,
        &env_id,
        root,
        &q.path,
        false,
        q.session_id.as_deref(),
    )
    .await
    {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_read_file_raw(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<FilePreviewQuery>,
) -> Response {
    if !state.verify_auth(&headers, q.token.as_deref()).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let root = q.workspace_root.as_deref().unwrap_or("/");
    let (checked, artifact) = match state.manager.preview_target(&env_id, root, &q.path).await {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::FORBIDDEN, e),
    };
    let bytes = match artifact {
        Some(bytes) => bytes,
        None => match state.manager.read_file_bytes(&env_id, &checked).await {
            Ok(b) => b,
            Err(e) => return json_err(StatusCode::BAD_GATEWAY, e),
        },
    };
    if bytes.len() > 25 * 1024 * 1024 {
        return json_err(StatusCode::PAYLOAD_TOO_LARGE, "文件超过 25MB 预览限制");
    }
    let (_, mime) = detect_file_preview_kind(&checked, &bytes);
    let file_name = std::path::Path::new(&checked)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let safe_ascii_name: String = file_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let disposition = if mime == "application/pdf" || mime.starts_with("image/") || mime.starts_with("text/") {
        format!("inline; filename=\"{}\"", safe_ascii_name)
    } else {
        format!("attachment; filename=\"{}\"", safe_ascii_name)
    };
    let mut resp = (StatusCode::OK, bytes).into_response();
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    if let Ok(hv) = HeaderValue::from_str(&disposition) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, hv);
    }
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    with_security_headers(resp)
}

async fn api_tail_task_log(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<FilePreviewQuery>,
) -> Response {
    if !state.verify_auth(&headers, q.token.as_deref()).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state.manager.tail_task_log(&env_id, &q.path, 16_384).await {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubagentInspectQuery {
    parent_thread_id: Option<String>,
    subagent_id: Option<String>,
    log_path: Option<String>,
    subagent_index: Option<usize>,
    role_hint: Option<String>,
    token: Option<String>,
}

async fn api_inspect_subagent(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Query(q): Query<SubagentInspectQuery>,
) -> Response {
    if !state.verify_auth(&headers, q.token.as_deref()).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state
        .manager
        .inspect_subagent(
            &env_id,
            q.parent_thread_id.as_deref(),
            q.subagent_id.as_deref(),
            q.log_path.as_deref(),
            q.subagent_index.unwrap_or(0),
            q.role_hint.as_deref(),
        )
        .await
    {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_rate_limits(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    match state.manager.refresh_rate_limits_unified(&env_id).await {
        Ok(val) => json_ok(val),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
}

async fn api_ws_upgrade(
    axum::Extension(DirectLan(lan)):axum::Extension<DirectLan>,
    ws: WebSocketUpgrade,
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Query(q): Query<WsQuery>,
) -> Response {
    if !state.verify_auth(&headers, q.token.as_deref()).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    ws.on_upgrade(move |socket| handle_ws_connection(socket, state,lan))
}

async fn handle_ws_connection(socket: WebSocket, state: Arc<GatewaySharedState>,lan:bool) {
    state.ws_clients.fetch_add(1, Ordering::Relaxed);
    let mut events_rx = state.manager.subscribe_events();
    let mut revoke_rx = state.revoke_tx.subscribe();
    let (mut sender, mut receiver) = socket.split();

    let filter=state.manager.clone();
    let send_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = revoke_rx.recv() => {
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
                ev = events_rx.recv() => {
                    match ev {
                        Ok(app_ev) => {
                            if !filter.mobile_event(&app_ev,lan) {continue;}
                            // 跳过高频终端字节流，避免移动端带宽浪费
                            if matches!(
                                app_ev,
                                crate::protocol::AppEvent::TerminalOutput { .. }
                                    | crate::protocol::AppEvent::TerminalExited { .. }
                            ) {
                                continue;
                            }
                            if let Ok(text) = serde_json::to_string(&app_ev) {
                                if sender.send(Message::Text(text.into())).await.is_err() {
                                    break;
                                }
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        if matches!(msg, Message::Close(_)) {
            break;
        }
    }
    send_task.abort();
    state.ws_clients.fetch_sub(1, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::companion::tunnel::build_reverse_tunnel_args;

    #[test]
    fn test_constant_time_eq_and_token_format() {
        let tok = generate_access_token();
        assert!(tok.starts_with("fc_"));
        assert!(tok.len() >= 48);
        assert!(constant_time_eq(&tok, &tok));
        assert!(!constant_time_eq(&tok, "fc_wrong"));
        assert!(!constant_time_eq("abc", "abd"));
    }

    #[test]
    fn test_reverse_tunnel_args_strict_security() {
        let args = build_reverse_tunnel_args("my-vps", 4789, 4789).expect("valid args");
        assert!(args.contains(&"-N".to_string()));
        assert!(args.contains(&"-T".to_string()));
        assert!(args.contains(&"127.0.0.1:4789:127.0.0.1:4789".to_string()));
        assert!(args.contains(&"--".to_string()));
        assert_eq!(args.last().unwrap(), "my-vps");
        assert!(!args.iter().any(|a| a.contains("StrictHostKeyChecking=no")));

        assert!(build_reverse_tunnel_args("-oProxyCommand=evil", 4789, 4789).is_err());
        assert!(build_reverse_tunnel_args("my-vps", 80, 4789).is_err());
    }

    #[tokio::test]
    async fn test_rate_limit_locks_after_five_failures() {
        let dir = std::env::temp_dir().join(format!("fc-companion-test-{}", Uuid::new_v4()));
        let store = Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
        let diag = Arc::new(DiagnosticsStore::new());
        let mgr = Arc::new(EnvironmentManager::new(diag.clone(), store.clone()));
        let gw = CompanionGateway::new(store, mgr, diag);

        for _ in 0..4 {
            gw.shared.record_login_failure("203.0.113.10").await;
            assert!(gw.shared.check_rate_limit("203.0.113.10").await.is_ok());
        }
        gw.shared.record_login_failure("203.0.113.10").await;
        assert!(gw.shared.check_rate_limit("203.0.113.10").await.is_err());

        gw.shared.clear_login_failure("203.0.113.10").await;
        assert!(gw.shared.check_rate_limit("203.0.113.10").await.is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn test_thread_queue_enqueue_promote_pop_and_remove() {
        let store = Arc::new(LocalStore::open(std::path::Path::new(":memory:")).unwrap());
        let diag = Arc::new(DiagnosticsStore::new());
        let mgr = Arc::new(EnvironmentManager::new(diag.clone(), store.clone()));

        let make_entry = |id: &str, text: &str| QueuedTurnEntry {
            id: id.to_string(),
            text: text.to_string(),
            input: vec![json!({ "type": "text", "text": text })],
            image_count: 0,
            cwd: Some("/tmp/demo".to_string()),
            model: None,
            effort: None,
            service_tier: None,
            approval_policy: None,
            sandbox_policy: None,
            created_at: 1000,
        };

        let (v1, q1) = mgr
            .enqueue_turn("env-1", "th-1", make_entry("q1", "第一条"))
            .await;
        assert_eq!(v1.id, "q1");
        assert_eq!(q1.len(), 1);

        let (_, q2) = mgr
            .enqueue_turn("env-1", "th-1", make_entry("q2", "第二条"))
            .await;
        assert_eq!(q2.len(), 2);

        // 提升 q2 到队首（模拟插队）
        let promoted = mgr
            .promote_queued_turn_to_front("env-1", "th-1", "q2")
            .await
            .expect("promoted");
        assert_eq!(promoted[0].id, "q2");
        assert_eq!(promoted[1].id, "q1");

        // 弹出队首应为 q2
        let (popped, remaining) = mgr
            .pop_front_queued_turn("env-1", "th-1")
            .await
            .expect("popped");
        assert_eq!(popped.id, "q2");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "q1");

        // 移除 q1 后队列清空
        let (removed, after) = mgr.remove_queued_turn("env-1", "th-1", "q1").await;
        assert!(removed.is_some());
        assert!(after.is_empty());
        assert!(mgr.list_queued_views("env-1", "th-1").await.is_empty());
    }
}

#[tokio::test]
async fn mobile_access_applies_to_bootstrap_http_and_events() {
    use tower::ServiceExt;
    let store=Arc::new(LocalStore::open(std::path::Path::new(":memory:")).unwrap());
    let diag=Arc::new(DiagnosticsStore::new());
    let manager=Arc::new(EnvironmentManager::new(diag.clone(), store.clone()));
    let gateway=CompanionGateway::new(store.clone(),manager.clone(),diag);
    let router=build_router(gateway.shared.clone());
    let mut profile=store.get_env_profile("env-local-mac").unwrap().unwrap();
    profile.options.desktop_only=true;
    store.upsert_env_profile(&profile).unwrap();
    let event=crate::protocol::AppEvent::Notification{env_id:profile.id.clone(),method:"turn/completed".into(),params:json!({})};
    assert!(!manager.mobile_event(&event,false));
    let token=gateway.shared.access_token.read().await.clone();
    let request=|route:&str|Request::builder().uri(route).header(header::AUTHORIZATION,format!("Bearer {token}")).body(axum::body::Body::empty()).unwrap();
    let hidden=router.clone().oneshot(request("/api/envs/env-local-mac/threads")).await.unwrap();
    assert_eq!(hidden.status(),StatusCode::FORBIDDEN);
    let response=router.clone().oneshot(request("/api/bootstrap")).await.unwrap();
    assert_eq!(response.status(),StatusCode::OK);
    let data=axum::body::to_bytes(response.into_body(),1000000).await.unwrap();
    let payload:Value=serde_json::from_slice(&data).unwrap();
    assert!(payload["profiles"].as_array().unwrap().iter().all(|p|p["id"]!=profile.id));
    for key in ["snapshots","projectsByEnv"] {
        assert!(payload[key].get(&profile.id).is_none());
    }
    profile.options.desktop_only=false;
    store.upsert_env_profile(&profile).unwrap();
    assert!(manager.mobile_event(&event,false));
    profile.options.lan_only=true;
    store.upsert_env_profile(&profile).unwrap();
    assert!(!manager.mobile_event(&event,false));
    assert!(manager.mobile_event(&event,true));
    for (ip,allowed) in [("127.0.0.1:1234",false),("192.168.1.42:1234",true),("203.0.113.2:1234",false)] {
        let mut req=request("/api/bootstrap");
        req.extensions_mut().insert(ConnectInfo(ip.parse::<SocketAddr>().unwrap()));
        let res=router.clone().oneshot(req).await.unwrap();
        let data=axum::body::to_bytes(res.into_body(),1000000).await.unwrap();
        let payload:Value=serde_json::from_slice(&data).unwrap();
        assert_eq!(payload["profiles"].as_array().unwrap().iter().any(|p|p["id"]==profile.id),allowed);
    }
}
