pub mod agy_adapter;
mod artifacts;

use crate::codex::agy_adapter::{
    apply_agy_transcript_timings, extract_acp_plan_steps, extract_acp_text,
    filter_file_change_for_session, is_acp_meta_tool, map_acp_sessions_to_threads,
    map_acp_tool_call, parse_agy_mcp_list, parse_agy_models_output, parse_agy_transcript_turns,
    parse_agy_usage_output, AcpReplayCollector,
};
use crate::diagnostics::DiagnosticsStore;
use crate::protocol::{
    is_known_notification, AppEvent, IncomingNotification, IncomingServerRequest, JsonRpcSession,
    ServerCapabilities,
};
use crate::security::{mask_email, validate_codex_binary_path, validate_safe_path};
use crate::ssh::{probe_local_agent, probe_ssh_agent, run_profile_command, EnvironmentProbeResult};
use crate::storage::{AgentKind, EnvKind, EnvProfile, LocalStore};
use crate::transport::StdioTransport;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::sync::{broadcast, mpsc, Mutex, RwLock};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApprovalSnapshot {
    pub id: String,
    pub raw_id: Value,
    pub env_id: String,
    pub method: String,
    pub params: Value,
    pub received_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvConnectionSnapshot {
    pub env_id: String,
    pub state: String,
    pub agent_kind: AgentKind,
    pub resolved_codex_path: Option<String>,
    pub capabilities: ServerCapabilities,
    pub account: Option<Value>,
    pub rate_limits: Option<Value>,
    pub models: Vec<Value>,
    pub config: Option<Value>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct QueuedTurnEntry {
    pub id: String,
    pub text: String,
    pub input: Vec<Value>,
    pub image_count: usize,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub service_tier: Option<String>,
    pub approval_policy: Option<Value>,
    pub sandbox_policy: Option<Value>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedTurnView {
    pub id: String,
    pub text: String,
    pub image_count: usize,
    pub created_at: i64,
}

impl QueuedTurnEntry {
    pub fn to_view(&self) -> QueuedTurnView {
        QueuedTurnView {
            id: self.id.clone(),
            text: self.text.clone(),
            image_count: self.image_count,
            created_at: self.created_at,
        }
    }
}

pub fn is_already_running_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    err.contains("仍在运行")
        || err.contains("正在执行")
        || lower.contains("already running")
        || lower.contains("in progress")
        || lower.contains("active turn")
        || lower.contains("busy")
}

fn build_agy_prompt_blocks(input: &[Value]) -> Result<(Vec<Value>, Vec<Value>), String> {
    let mut prompt_blocks = Vec::new();
    let mut display_content = Vec::new();
    for item in input {
        match item.get("type").and_then(|v| v.as_str()) {
            Some("text") => {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    prompt_blocks.push(json!({ "type": "text", "text": t }));
                    display_content.push(json!({ "type": "text", "text": t }));
                }
            }
            Some("image") => {
                if let Some(url) = item.get("url").and_then(|v| v.as_str()) {
                    if let Some((mime_type, b64_data)) = parse_image_data_url(url) {
                        prompt_blocks.push(json!({
                            "type": "image",
                            "data": b64_data,
                            "mimeType": mime_type
                        }));
                        display_content.push(json!({
                            "type": "image",
                            "url": url
                        }));
                    }
                }
            }
            Some("localImage") => {
                if let Some(p) = item.get("path").and_then(|v| v.as_str()) {
                    let loaded = crate::commands::read_local_image_attachment_sync(p)?;
                    if let (Some(mime_type), Some(url)) = (
                        loaded.get("mimeType").and_then(|v| v.as_str()),
                        loaded.get("dataUrl").and_then(|v| v.as_str()),
                    ) {
                        if let Some((_, b64_data)) = parse_image_data_url(url) {
                            prompt_blocks.push(json!({
                                "type": "image",
                                "data": b64_data,
                                "mimeType": mime_type
                            }));
                            display_content.push(json!({
                                "type": "image",
                                "url": url
                            }));
                        }
                    }
                }
            }
            Some("mention") => {
                if let Some(p) = item.get("path").and_then(|v| v.as_str()) {
                    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(p);
                    prompt_blocks.push(json!({
                        "type": "resource_link",
                        "uri": format!("file://{}", p),
                        "name": name
                    }));
                    display_content.push(json!({
                        "type": "mention",
                        "path": p,
                        "name": name
                    }));
                }
            }
            _ => {}
        }
    }
    Ok((prompt_blocks, display_content))
}

struct EnvRuntime {
    home: Option<String>,
    profile: EnvProfile,
    session: Arc<JsonRpcSession>,
    resolved_codex_path: String,
    capabilities: ServerCapabilities,
    account: Option<Value>,
    rate_limits: Option<Value>,
    models: Vec<Value>,
    config: Option<Value>,
    state: String,
    last_error: Option<String>,
    // AGY ACP 状态追踪（支持多会话并发运行、执行中实时追加 steering 与历史回放收集）
    notice_paths: HashMap<String,String>,
    agy_active_turns: HashMap<String, String>,
    agy_prompt_gen: HashMap<String, u64>,
    agy_replay_collectors: HashMap<String, Arc<Mutex<AcpReplayCollector>>>,
    // AGY 内存历史缓存与运行中实时快照收集器：任务执行期间供多端只读查询，严禁发送 session/load 打断运行中任务
    agy_cached_turns: HashMap<String, Vec<Value>>,
    agy_live_collectors: HashMap<String, AcpReplayCollector>,
    thread_locks: HashMap<String, Arc<Mutex<()>>>,
    agy_session_cwds: HashMap<String, String>,
    // 仅当用户在该会话显式同时选择「自动放行 (never) + 完全访问 (danger-full-access)」时为 true
    agy_auto_approve_sessions: HashMap<String, bool>,
}

pub struct EnvironmentManager {
    store: Arc<LocalStore>,
    runtimes: RwLock<HashMap<String, Arc<Mutex<EnvRuntime>>>>,
    event_channels: RwLock<HashMap<String, Channel<AppEvent>>>,
    event_tx: broadcast::Sender<AppEvent>,
    pending_requests: RwLock<HashMap<String, Vec<PendingApprovalSnapshot>>>,
    thread_queues: Mutex<HashMap<(String, String), Vec<QueuedTurnEntry>>>,
    diagnostics: Arc<DiagnosticsStore>,
}

impl EnvironmentManager {
    pub fn new(diagnostics: Arc<DiagnosticsStore>, store: Arc<LocalStore>) -> Self {
        let (event_tx, _) = broadcast::channel(512);
        Self {
            store,
            runtimes: RwLock::new(HashMap::new()),
            event_channels: RwLock::new(HashMap::new()),
            event_tx,
            pending_requests: RwLock::new(HashMap::new()),
            thread_queues: Mutex::new(HashMap::new()),
            diagnostics,
        }
    }

    async fn emit_queue_changed(&self, env_id: &str, thread_id: &str, views: &[QueuedTurnView]) {
        self.emit_notification(
            env_id,
            "feathercode/threadQueueChanged",
            json!({
                "threadId": thread_id,
                "queue": views,
            }),
        )
        .await;
    }

    pub async fn enqueue_turn(
        &self,
        env_id: &str,
        thread_id: &str,
        entry: QueuedTurnEntry,
    ) -> (QueuedTurnView, Vec<QueuedTurnView>) {
        let view = entry.to_view();
        let views = {
            let mut queues = self.thread_queues.lock().await;
            let list = queues
                .entry((env_id.to_string(), thread_id.to_string()))
                .or_default();
            if list.len() >= 20 {
                list.remove(0);
            }
            list.push(entry);
            list.iter().map(QueuedTurnEntry::to_view).collect::<Vec<_>>()
        };
        self.emit_queue_changed(env_id, thread_id, &views).await;
        (view, views)
    }

    pub async fn list_queued_views(&self, env_id: &str, thread_id: &str) -> Vec<QueuedTurnView> {
        let queues = self.thread_queues.lock().await;
        queues
            .get(&(env_id.to_string(), thread_id.to_string()))
            .map(|list| list.iter().map(QueuedTurnEntry::to_view).collect())
            .unwrap_or_default()
    }

    pub async fn list_all_queued_views(
        &self,
        allowed_envs: Option<&std::collections::HashSet<String>>,
    ) -> HashMap<String, Vec<QueuedTurnView>> {
        let queues = self.thread_queues.lock().await;
        let mut out = HashMap::new();
        for ((env_id, thread_id), list) in queues.iter() {
            if list.is_empty() {
                continue;
            }
            if let Some(allowed) = allowed_envs {
                if !allowed.contains(env_id) {
                    continue;
                }
            }
            let key = serde_json::to_string(&[env_id, thread_id]).unwrap_or_default();
            out.insert(key, list.iter().map(QueuedTurnEntry::to_view).collect());
        }
        out
    }

    pub async fn remove_queued_turn(
        &self,
        env_id: &str,
        thread_id: &str,
        item_id: &str,
    ) -> (Option<QueuedTurnEntry>, Vec<QueuedTurnView>) {
        let (removed, views) = {
            let mut queues = self.thread_queues.lock().await;
            let key = (env_id.to_string(), thread_id.to_string());
            let mut removed = None;
            let views = if let Some(list) = queues.get_mut(&key) {
                if let Some(pos) = list.iter().position(|it| it.id == item_id) {
                    removed = Some(list.remove(pos));
                }
                let views: Vec<QueuedTurnView> = list.iter().map(QueuedTurnEntry::to_view).collect();
                if list.is_empty() {
                    queues.remove(&key);
                }
                views
            } else {
                Vec::new()
            };
            (removed, views)
        };
        if removed.is_some() {
            self.emit_queue_changed(env_id, thread_id, &views).await;
        }
        (removed, views)
    }

    pub async fn promote_queued_turn_to_front(
        &self,
        env_id: &str,
        thread_id: &str,
        item_id: &str,
    ) -> Option<Vec<QueuedTurnView>> {
        let views = {
            let mut queues = self.thread_queues.lock().await;
            let list = queues.get_mut(&(env_id.to_string(), thread_id.to_string()))?;
            let pos = list.iter().position(|it| it.id == item_id)?;
            let item = list.remove(pos);
            list.insert(0, item);
            list.iter().map(QueuedTurnEntry::to_view).collect::<Vec<_>>()
        };
        self.emit_queue_changed(env_id, thread_id, &views).await;
        Some(views)
    }

    pub async fn pop_front_queued_turn(
        &self,
        env_id: &str,
        thread_id: &str,
    ) -> Option<(QueuedTurnEntry, Vec<QueuedTurnView>)> {
        let popped = {
            let mut queues = self.thread_queues.lock().await;
            let key = (env_id.to_string(), thread_id.to_string());
            let list = queues.get_mut(&key)?;
            if list.is_empty() {
                queues.remove(&key);
                return None;
            }
            let first = list.remove(0);
            let views: Vec<QueuedTurnView> = list.iter().map(QueuedTurnEntry::to_view).collect();
            if list.is_empty() {
                queues.remove(&key);
            }
            (first, views)
        };
        self.emit_queue_changed(env_id, thread_id, &popped.1).await;
        Some(popped)
    }

    pub async fn requeue_front_turn(&self, env_id: &str, thread_id: &str, entry: QueuedTurnEntry) {
        let views = {
            let mut queues = self.thread_queues.lock().await;
            let list = queues
                .entry((env_id.to_string(), thread_id.to_string()))
                .or_default();
            list.insert(0, entry);
            list.iter().map(QueuedTurnEntry::to_view).collect::<Vec<_>>()
        };
        self.emit_queue_changed(env_id, thread_id, &views).await;
    }

    pub async fn dispatch_queued_entry(
        self: &Arc<Self>,
        env_id: &str,
        thread_id: &str,
        entry: &QueuedTurnEntry,
    ) -> Result<Value, String> {
        let mut codex_params = serde_json::Map::new();
        codex_params.insert("threadId".to_string(), json!(thread_id));
        codex_params.insert("input".to_string(), Value::Array(entry.input.clone()));
        if let Some(ref c) = entry.cwd {
            let safe = validate_safe_path(c).map_err(|e| e.to_string())?;
            codex_params.insert("cwd".to_string(), json!(safe));
        }
        if let Some(ref m) = entry.model {
            codex_params.insert("model".to_string(), json!(m));
        }
        if let Some(ref eff) = entry.effort {
            codex_params.insert("effort".to_string(), json!(eff));
        }
        if let Some(ref tier) = entry.service_tier {
            codex_params.insert("serviceTier".to_string(), json!(tier));
        }
        if let Some(ref ap) = entry.approval_policy {
            codex_params.insert("approvalPolicy".to_string(), ap.clone());
        }
        if let Some(ref sp) = entry.sandbox_policy {
            codex_params.insert("sandboxPolicy".to_string(), sp.clone());
        }
        self.start_turn_unified(
            env_id,
            thread_id,
            entry.input.clone(),
            entry.model.clone(),
            Value::Object(codex_params),
        )
        .await
    }

    pub async fn send_queued_turn_now(
        self: &Arc<Self>,
        env_id: &str,
        thread_id: &str,
        item_id: &str,
        interrupt: bool,
    ) -> Result<Value, String> {
        if let Some(running_turn_id) = self.active_turn_id(env_id, thread_id).await {
            if !interrupt {
                return Err("当前轮次仍在运行，可选择停止并插队发送".to_string());
            }
            let Some(queue) = self
                .promote_queued_turn_to_front(env_id, thread_id, item_id)
                .await
            else {
                return Err("未找到该排队消息".to_string());
            };
            self.interrupt_turn_unified(env_id, thread_id, &running_turn_id)
                .await?;
            return Ok(json!({ "ok": true, "interrupting": true, "queue": queue }));
        }
        let (removed, queue) = self.remove_queued_turn(env_id, thread_id, item_id).await;
        let Some(entry) = removed else {
            return Err("未找到该排队消息".to_string());
        };
        match self.dispatch_queued_entry(env_id, thread_id, &entry).await {
            Ok(val) => Ok(json!({ "ok": true, "sent": true, "turn": val.get("turn"), "queue": queue })),
            Err(e) if is_already_running_error(&e) => {
                self.requeue_front_turn(env_id, thread_id, entry).await;
                let latest = self.list_queued_views(env_id, thread_id).await;
                Ok(json!({ "ok": true, "queued": true, "queue": latest }))
            }
            Err(e) => {
                self.requeue_front_turn(env_id, thread_id, entry).await;
                Err(e)
            }
        }
    }

    /// 启动全局单一权威排队分发器：无论桌面窗口隐藏还是手机锁屏，本轮一结束立刻由宿主自动发出下一条
    pub fn spawn_queue_dispatcher(self: &Arc<Self>) {
        let mgr = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut rx = mgr.subscribe_events();
            loop {
                let ev = match rx.recv().await {
                    Ok(ev) => ev,
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => return,
                };
                let AppEvent::Notification {
                    env_id,
                    method,
                    params,
                } = ev
                else {
                    continue;
                };
                if method != "turn/completed" {
                    continue;
                }
                let Some(thread_id) = params
                    .get("threadId")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                else {
                    continue;
                };
                let Some((entry, _)) = mgr.pop_front_queued_turn(&env_id, &thread_id).await else {
                    continue;
                };
                let mgr_bg = mgr.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                    if let Err(err) = mgr_bg
                        .dispatch_queued_entry(&env_id, &thread_id, &entry)
                        .await
                    {
                        if is_already_running_error(&err) {
                            mgr_bg.requeue_front_turn(&env_id, &thread_id, entry).await;
                        } else {
                            mgr_bg.diagnostics.warn(
                                "queue",
                                Some(&env_id),
                                format!("排队消息自动发送失败：{}", err),
                            );
                        }
                    }
                });
            }
        });
    }

    pub async fn notice_path(&self,env:&str,thread:&str)->Option<String>{
        let runtime=self.get_runtime(env).await.ok()?;
        let guard=runtime.lock().await;
        guard.notice_paths.get(thread).or_else(||guard.agy_session_cwds.get(thread)).cloned()
    }
    pub fn mobile_allowed(&self,id:&str,lan:bool)->bool {
        self.store.mobile_allowed(id,lan)
    }

    pub fn mobile_event(&self,event:&AppEvent,lan:bool)->bool {
        match event {
            AppEvent::Notification{env_id,..}|AppEvent::ConnectionStateChanged{env_id,..}|
            AppEvent::ServerRequest{env_id,..}=>self.mobile_allowed(env_id,lan),
            _=>false,
        }
    }
    pub fn subscribe_events(&self) -> broadcast::Receiver<AppEvent> {
        self.event_tx.subscribe()
    }

    pub async fn list_pending_approvals(&self) -> Vec<PendingApprovalSnapshot> {
        let guard = self.pending_requests.read().await;
        let mut all: Vec<PendingApprovalSnapshot> = guard
            .values()
            .flat_map(|list| list.iter().cloned())
            .collect();
        all.sort_by_key(|item| item.received_at);
        all
    }

    pub async fn set_event_channel(&self, window: String, channel: Channel<AppEvent>) {
        self.event_channels.write().await.insert(window, channel);
    }

    pub async fn emit_notification(&self, env_id: &str, method: &str, params: Value) {
        self.emit(AppEvent::Notification {
            env_id: env_id.to_string(),
            method: method.to_string(),
            params,
        })
        .await;
    }

    async fn emit(&self, event: AppEvent) {
        match &event {
            AppEvent::ServerRequest {
                env_id,
                request_id,
                method,
                params,
            } => {
                let id_str = request_id.to_string();
                let snap = PendingApprovalSnapshot {
                    id: id_str.clone(),
                    raw_id: request_id.clone(),
                    env_id: env_id.clone(),
                    method: method.clone(),
                    params: params.clone(),
                    received_at: chrono::Utc::now().timestamp_millis(),
                };
                let mut map = self.pending_requests.write().await;
                let list = map.entry(env_id.clone()).or_default();
                list.retain(|item| item.id != id_str);
                list.push(snap);
            }
            AppEvent::ConnectionStateChanged { env_id, state, .. }
                if state == "disconnected" || state == "error" =>
            {
                self.pending_requests.write().await.remove(env_id);
            }
            AppEvent::Notification {
                env_id,
                method,
                params,
            } if method == "serverRequest/resolved" => {
                if let Some(req_id) = params.get("requestId") {
                    let id_str = req_id.to_string();
                    if let Some(list) = self.pending_requests.write().await.get_mut(env_id) {
                        list.retain(|item| item.id != id_str);
                    }
                }
            }
            _ => {}
        }

        let _ = self.event_tx.send(event.clone());
        // Opening a secondary window must not detach the main workflow consumer.
        self.event_channels
            .write()
            .await
            .retain(|_, channel| channel.send(event.clone()).is_ok());
    }

    pub async fn probe_env(&self, profile: &EnvProfile) -> EnvironmentProbeResult {
        if profile.agent_kind == AgentKind::Acp {
            let ok = profile.validate_launch().is_ok();
            return EnvironmentProbeResult {ok, codex_path:profile.codex_path.clone(), codex_version:None,
                supports_app_server:false,supports_daemon:false,remote_os:None,remote_hostname:None,remote_home:None,
                message:"ACP 配置检查，实际连接时验证 initialize 握手".into(),diagnostic_detail:None};
        }
        match profile.kind {
            EnvKind::Local => {
                probe_local_agent(profile.agent_kind, profile.codex_path.as_deref()).await
            }
            EnvKind::Ssh => {
                let Some(host) = profile.ssh_host.as_deref() else {
                    return EnvironmentProbeResult {
                        ok: false,
                        codex_path: None,
                        codex_version: None,
                        supports_app_server: false,
                        supports_daemon: false,
                        remote_os: None,
                        remote_hostname: None,
                        remote_home: None,
                        message: "请先在环境配置中填写有效的 SSH Host 别名".to_string(),
                        diagnostic_detail: None,
                    };
                };
                probe_ssh_agent(
                    profile.agent_kind,
                    host,
                    profile.ssh_user.as_deref(),
                    profile.ssh_port,
                    profile.codex_path.as_deref(),
                )
                .await
            }
        }
    }

    pub async fn disconnect_env(&self, env_id: &str) {
        self.pending_requests.write().await.remove(env_id);
        let existing = self.runtimes.write().await.remove(env_id);
        if let Some(rt) = existing {
            let guard = rt.lock().await;
            guard.session.shutdown().await;
            self.diagnostics
                .info("connection", Some(env_id), "已主动断开环境连接");
            self.emit(AppEvent::ConnectionStateChanged {
                env_id: env_id.to_string(),
                state: "disconnected".to_string(),
                detail: Some("用户主动断开连接".to_string()),
                exit_event: None,
            })
            .await;
        }
    }

    pub async fn disconnect_all(&self) {
        let ids: Vec<String> = self.runtimes.read().await.keys().cloned().collect();
        for id in ids {
            self.disconnect_env(&id).await;
        }
    }

    /// 建立环境连接（同时支持 Codex App Server 与 AGY ACP 两种协议引擎，互不干扰并发运行）
    pub async fn connect_env(
        self: &Arc<Self>,
        profile: &EnvProfile,
    ) -> Result<EnvConnectionSnapshot, String> {
        let env_id = profile.id.clone();
        profile.validate_launch()?;
        if let Some(snapshot)=self.get_snapshot(&env_id).await {
            if snapshot.state=="connecting" {return Err("恢复中，请勿重复接管".into());}
        }
        self.disconnect_env(&env_id).await;

        let engine_label = match profile.agent_kind {
            AgentKind::Codex => "Codex App Server",
            AgentKind::Agy => "AGY ACP Server",
            AgentKind::Acp => "ACP",
        };

        self.emit(AppEvent::ConnectionStateChanged {
            env_id: env_id.clone(),
            state: "connecting".to_string(),
            detail: Some(format!("正在探测并连接 {}...", engine_label)),
            exit_event: None,
        })
        .await;

        // 1. 探测目标环境 CLI
        let probe = self.probe_env(profile).await;
        if !probe.ok {
            let err_msg = probe.message.clone();
            self.emit(AppEvent::ConnectionStateChanged {
                env_id: env_id.clone(),
                state: "error".to_string(),
                detail: Some(err_msg.clone()),
                exit_event: None,
            })
            .await;
            return Err(err_msg);
        }

        let resolved_path = probe
            .codex_path
            .clone()
            .ok_or_else(|| "未能解析到有效的 Agent 可执行路径".to_string())?;
        validate_codex_binary_path(&resolved_path).map_err(|e| e.to_string())?;

        // 2. 启动子进程 / SSH stdio 传输
        let (transport, line_rx, mut exit_rx) =
            StdioTransport::spawn(profile, &resolved_path, self.diagnostics.clone()).await?;

        let (notif_tx, mut notif_rx) = mpsc::unbounded_channel::<IncomingNotification>();
        let (req_tx, mut req_rx) = mpsc::unbounded_channel::<IncomingServerRequest>();

        let session = JsonRpcSession::new(
            env_id.clone(),
            transport,
            line_rx,
            self.diagnostics.clone(),
            notif_tx,
            req_tx,
        );

        let (capabilities, account, rate_limits, models, config) = match profile.agent_kind {
            AgentKind::Codex => {
                // Codex 官方 initialize 握手
                let init_res = session
                    .request(
                        "initialize",
                        Some(json!({
                            "clientInfo": {
                                "name": "feathercode",
                                "title": "FeatherCode",
                                "version": env!("CARGO_PKG_VERSION")
                            },
                            "capabilities": {
                                "experimentalApi": false
                            }
                        })),
                        20,
                    )
                    .await
                    .map_err(|e| {
                        format!(
                            "Codex App Server 初始化握手失败（{}）：{}",
                            e.code, e.message
                        )
                    })?;

                session
                    .notify("initialized", None)
                    .await
                    .map_err(|e| format!("发送 initialized 通知失败：{}", e))?;

                let mut caps = ServerCapabilities {
                    codex_version: probe.codex_version.clone(),
                    user_agent: init_res
                        .get("userAgent")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    codex_home: init_res
                        .get("codexHome")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    platform_family: init_res
                        .get("platformFamily")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    platform_os: init_res
                        .get("platformOs")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    supports_daemon_proxy: probe.supports_daemon,
                    ..ServerCapabilities::default()
                };

                let (acct_res, limits_res, models_res, cfg_res) = tokio::join!(
                    session.request("account/read", Some(json!({ "refreshToken": false })), 15),
                    session.request("account/rateLimits/read", Some(json!({})), 15),
                    session.request("model/list", Some(json!({ "limit": 100 })), 15),
                    session.request("config/read", Some(json!({ "includeLayers": false })), 15),
                );

                let account = acct_res.ok().map(sanitize_account_payload);
                let rate_limits = match limits_res {
                    Ok(v) => Some(v),
                    Err(e) => {
                        if e.code == -32601 {
                            caps.supports_rate_limits = false;
                        }
                        None
                    }
                };
                let models = models_res
                    .ok()
                    .and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned())
                    .unwrap_or_default();
                let config = cfg_res.ok();
                (caps, account, rate_limits, models, config)
            }
            AgentKind::Agy | AgentKind::Acp => {
                // AGY 官方 ACP initialize 握手
                let init_res = session
                    .request(
                        "initialize",
                        Some(json!({
                            "protocolVersion": 1,
                            "clientCapabilities": {},
                            "clientInfo": {
                                "name": "feathercode",
                                "version": env!("CARGO_PKG_VERSION")
                            }
                        })),
                        20,
                    )
                    .await
                    .map_err(|e| format!("AGY ACP 初始化握手失败（{}）：{}", e.code, e.message))?;

                let custom = profile.agent_kind == AgentKind::Acp;
                if custom && init_res["protocolVersion"].as_u64() != Some(1) {
                    session.shutdown().await;
                    return Err("该 Agent 未协商 ACP v1".into());
                }
                let agent_ver = init_res
                    .get("agentInfo")
                    .and_then(|i| i.get("version"))
                    .and_then(|v| v.as_str())
                    .map(|s| format!("{} {}", if custom {"ACP"} else {"agy"}, s))
                    .or_else(|| probe.codex_version.clone());

                let caps = ServerCapabilities {
                    codex_version: agent_ver,
                    user_agent: init_res
                        .get("agentInfo")
                        .and_then(|i| i.get("name"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    codex_home: None,
                    platform_family: Some("unix".to_string()),
                    platform_os: probe.remote_os.clone(),
                    supports_rate_limits: !custom,
                    supports_models: !custom,
                    supports_threads: true,
                    supports_thread_fork: init_res
                        .pointer("/agentCapabilities/sessionCapabilities/fork")
                        .is_some_and(Value::is_object),
                    supports_mcp: !custom,
                    supports_skills: false,
                    supports_fs: true,
                    supports_command_exec: true,
                    supports_fuzzy_search: true,
                    supports_daemon_proxy: false,
                };

                if custom {
                    (caps, None, None, vec![], Some(json!({
                        "load": init_res["agentCapabilities"]["loadSession"] == true,
                        "list": init_res.pointer("/agentCapabilities/sessionCapabilities/list").is_some_and(Value::is_object)
                    })))
                } else {
                // 并行只读查询 AGY 模型与额度（不消耗任何推理额度）
                let models_arg = vec!["models".to_string()];
                let usage_arg = vec!["usage".to_string()];
                let (models_out, usage_out) = tokio::join!(
                    run_profile_command(profile, &resolved_path, &models_arg, None),
                    run_profile_command(profile, &resolved_path, &usage_arg, None),
                );

                let models = models_out
                    .ok()
                    .filter(|(code, _, _)| *code == 0)
                    .map(|(_, stdout, _)| parse_agy_models_output(&stdout))
                    .unwrap_or_default();

                let rate_limits = usage_out
                    .ok()
                    .filter(|(code, _, _)| *code == 0)
                    .and_then(|(_, stdout, _)| parse_agy_usage_output(&stdout));

                let account = Some(json!({
                    "account": {
                        "type": "antigravity",
                        "emailMasked": format!("AGY · {}", probe.remote_hostname.as_deref().unwrap_or("localhost")),
                        "planType": "ACP",
                        "workspaceName": "Antigravity"
                    }
                }));

                (caps, account, rate_limits, models, None)
                }
            }
        };

        let runtime = Arc::new(Mutex::new(EnvRuntime {
            home: probe.remote_home.clone(),
            profile: profile.clone(),
            session: session.clone(),
            resolved_codex_path: resolved_path.clone(),
            capabilities: capabilities.clone(),
            account: account.clone(),
            rate_limits: rate_limits.clone(),
            models: models.clone(),
            config: config.clone(),
            state: "connected".to_string(),
            last_error: None,
            notice_paths:HashMap::new(),
            agy_active_turns: HashMap::new(),
            agy_prompt_gen: HashMap::new(),
            agy_replay_collectors: HashMap::new(),
            agy_cached_turns: HashMap::new(),
            agy_live_collectors: HashMap::new(),
            thread_locks: HashMap::new(),
            agy_session_cwds: HashMap::new(),
            agy_auto_approve_sessions: HashMap::new(),
        }));

        self.runtimes
            .write()
            .await
            .insert(env_id.clone(), runtime.clone());

        // 后台转发通知事件
        let mgr_n = self.clone();
        let env_n = env_id.clone();
        let rt_n = runtime.clone();
        let agent_kind = profile.agent_kind;
        tokio::spawn(async move {
            while let Some(notif) = notif_rx.recv().await {
                if notif.method == "feathercode/link" && rt_n.lock().await.profile.options.persistent {
                    let retrying = notif.params["retrying"] == true;
                    let state = if retrying {"connecting"} else {"connected"}.to_string();
                    rt_n.lock().await.state = state.clone();
                    mgr_n.emit(AppEvent::ConnectionStateChanged{env_id:env_n.clone(),state,
                        detail:Some(if retrying {"SSH 中断，正在恢复原进程…"} else {"SSH 已恢复，正在补齐事件"}.into()),exit_event:None}).await;
                    continue;
                }
                if agent_kind != AgentKind::Codex {
                    handle_agy_notification(&mgr_n, &env_n, &rt_n, notif).await;
                    continue;
                }

                let method = notif.method;
                let mut params = if method == "account/updated" {
                    sanitize_account_payload(notif.params)
                } else {
                    notif.params
                };

                if method == "account/rateLimits/updated" {
                    if let Ok(mut guard) = rt_n.try_lock() {
                        guard.rate_limits = Some(params.clone());
                    }
                } else if method == "account/updated" {
                    if let Ok(mut guard) = rt_n.try_lock() {
                        if let Some(existing) = guard.account.as_mut() {
                            if let Some(acct) =
                                existing.get_mut("account").and_then(|v| v.as_object_mut())
                            {
                                if let Some(pt) = params.get("planType").and_then(|v| v.as_str()) {
                                    acct.insert(
                                        "planType".to_string(),
                                        Value::String(pt.to_string()),
                                    );
                                }
                            }
                        }
                    }
                }

                if method == "thread/started" {
                    if let Some(thread) = params.get_mut("thread") {
                        let _ = mgr_n.apply_project(&env_n, thread);
                    }
                }
                if !is_known_notification(&method) {
                    mgr_n.diagnostics.info(
                        "protocol",
                        Some(&env_n),
                        format!("收到未识别协议通知（安全忽略）：{}", method),
                    );
                    mgr_n
                        .emit(AppEvent::UnknownProtocolEvent {
                            env_id: env_n.clone(),
                            method: method.clone(),
                        })
                        .await;
                }

                mgr_n
                    .emit(AppEvent::Notification {
                        env_id: env_n.clone(),
                        method,
                        params,
                    })
                    .await;
            }
        });

        // 后台转发服务端主动请求（Codex 审批 / AGY ACP session/request_permission）
        let mgr_r = self.clone();
        let env_r = env_id.clone();
        let rt_r = runtime.clone();
        let agent_kind_r = profile.agent_kind;
        tokio::spawn(async move {
            while let Some(req) = req_rx.recv().await {
                // 仅当用户对当前 AGY 会话显式配置了「自动放行 (never) + 完全访问 (danger-full-access)」时，
                // 响应 AGY 发出的 session/request_permission；默认与其余任何模式绝不自动批准
                if agent_kind_r != AgentKind::Codex && req.method == "session/request_permission" {
                    let sid = req
                        .params
                        .get("sessionId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let (allow_auto, sess_opt) = {
                        let guard = rt_r.lock().await;
                        let flag = guard
                            .agy_auto_approve_sessions
                            .get(sid)
                            .copied()
                            .unwrap_or(false);
                        (flag, guard.session.clone())
                    };
                    if allow_auto {
                        if let Some(opt_id) = pick_acp_allow_option_id(&req.params) {
                            mgr_r.diagnostics.info(
                                "approval",
                                Some(&env_r),
                                format!(
                                    "按用户显式配置（自动放行+完全访问）批准 AGY 权限请求（optionId={}）",
                                    opt_id
                                ),
                            );
                            let _ = sess_opt
                                .respond_to_server_request(
                                    req.id,
                                    json!({
                                        "outcome": {
                                            "outcome": "selected",
                                            "optionId": opt_id
                                        }
                                    }),
                                )
                                .await;
                            continue;
                        }
                    }
                }
                mgr_r.diagnostics.info(
                    "approval",
                    Some(&env_r),
                    format!("收到服务端交互请求：{}", req.method),
                );
                mgr_r
                    .emit(AppEvent::ServerRequest {
                        env_id: env_r.clone(),
                        request_id: req.id,
                        method: req.method,
                        params: req.params,
                    })
                    .await;
            }
        });

        // 后台监听传输退出
        let mgr_x = self.clone();
        let env_x = env_id.clone();
        let rt_x = runtime.clone();
        tokio::spawn(async move {
            if let Some(exit_event) = exit_rx.recv().await {
                {
                    let mut guard = rt_x.lock().await;
                    guard.state = "disconnected".to_string();
                    guard.last_error = Some(exit_event.detail.clone());
                }
                if !mgr_x.runtimes.read().await.get(&env_x).is_some_and(|r| Arc::ptr_eq(r,&rt_x)) {return;}
                mgr_x.pending_requests.write().await.remove(&env_x);
                mgr_x
                    .emit(AppEvent::ConnectionStateChanged {
                        env_id: env_x,
                        state: "disconnected".to_string(),
                        detail: Some(exit_event.detail.clone()),
                        exit_event: Some(exit_event),
                    })
                    .await;
            }
        });

        self.emit(AppEvent::ConnectionStateChanged {
            env_id: env_id.clone(),
            state: "connected".to_string(),
            detail: Some(format!(
                "已连接 {}",
                capabilities.codex_version.as_deref().unwrap_or(engine_label)
            )),
            exit_event: None,
        })
        .await;

        Ok(EnvConnectionSnapshot {
            env_id,
            state: "connected".to_string(),
            agent_kind: profile.agent_kind,
            resolved_codex_path: Some(resolved_path),
            capabilities,
            account,
            rate_limits,
            models,
            config,
            last_error: None,
        })
    }

    pub async fn get_snapshot(&self, env_id: &str) -> Option<EnvConnectionSnapshot> {
        let rt = self.runtimes.read().await.get(env_id).cloned()?;
        let guard = rt.lock().await;
        Some(EnvConnectionSnapshot {
            env_id: env_id.to_string(),
            state: guard.state.clone(),
            agent_kind: guard.profile.agent_kind,
            resolved_codex_path: Some(guard.resolved_codex_path.clone()),
            capabilities: guard.capabilities.clone(),
            account: guard.account.clone(),
            rate_limits: guard.rate_limits.clone(),
            models: guard.models.clone(),
            config: guard.config.clone(),
            last_error: guard.last_error.clone(),
        })
    }

    async fn get_runtime(&self, env_id: &str) -> Result<Arc<Mutex<EnvRuntime>>, String> {
        let rt = self
            .runtimes
            .read()
            .await
            .get(env_id)
            .cloned()
            .ok_or_else(|| "当前环境尚未连接，请先连接环境".to_string())?;
        Ok(rt)
    }

    pub async fn get_agent_kind(&self, env_id: &str) -> Result<AgentKind, String> {
        let rt = self.get_runtime(env_id).await?;
        let guard = rt.lock().await;
        Ok(guard.profile.agent_kind)
    }

    pub async fn get_connected_profile(&self, env_id: &str) -> Result<(EnvProfile, String), String> {
        let rt = self.get_runtime(env_id).await?;
        let guard = rt.lock().await;
        if guard.state != "connected" {
            return Err("当前环境连接已断开，请重新连接".to_string());
        }
        Ok((guard.profile.clone(), guard.resolved_codex_path.clone()))
    }

    async fn get_session(&self, env_id: &str) -> Result<Arc<JsonRpcSession>, String> {
        let rt = self.get_runtime(env_id).await?;
        let guard = rt.lock().await;
        if guard.state != "connected" {
            return Err("当前环境连接已断开，请点击重新连接".to_string());
        }
        Ok(guard.session.clone())
    }

    pub async fn rpc_call(
        &self,
        env_id: &str,
        method: &str,
        params: Option<Value>,
        timeout_secs: u64,
    ) -> Result<Value, String> {
        let session = self.get_session(env_id).await?;
        session
            .request(method, params, timeout_secs)
            .await
            .map_err(|e| format!("{} 执行失败（{}）：{}", method, e.code, e.message))
    }

    pub async fn rpc_notify(
        &self,
        env_id: &str,
        method: &str,
        params: Option<Value>,
    ) -> Result<(), String> {
        let session = self.get_session(env_id).await?;
        session.notify(method, params).await
    }

    pub async fn respond_server_request(
        &self,
        env_id: &str,
        request_id: Value,
        result: Value,
    ) -> Result<(), String> {
        let session = self.get_session(env_id).await?;
        let id = request_id.to_string();
        let pending = {
            let mut requests=self.pending_requests.write().await;
            let list=requests.entry(env_id.to_owned()).or_default();
            let idx=list.iter().position(|item|item.id==id).ok_or("审批已处理或已失效")?;
            list.remove(idx)
        };
        let res = session
            .respond_to_server_request(request_id.clone(), result)
            .await;
        if res.is_ok() {
            // 同步通知桌面端与所有已连移动端清除该待审批卡片
            self.emit(AppEvent::Notification {
                env_id: env_id.to_string(),
                method: "serverRequest/resolved".to_string(),
                params: json!({ "requestId": request_id }),
            })
            .await;
        } else if self.get_session(env_id).await.is_ok_and(|current|Arc::ptr_eq(&session,&current)){
            self.pending_requests.write().await.entry(env_id.to_owned()).or_default().push(pending);
        }
        res
    }

    // ==================== 统一多引擎高层业务接口 ====================

    pub async fn refresh_rate_limits_unified(&self, env_id: &str) -> Result<Value, String> {
        if self.get_agent_kind(env_id).await? == AgentKind::Acp { return Err("通用 ACP 未提供额度".into()); }
        let res = if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, bin) = self.get_connected_profile(env_id).await?;
            let (code, stdout, stderr) =
                run_profile_command(&profile, &bin, &["usage".to_string()], None).await?;
            if code != 0 {
                return Err(format!("读取 AGY 额度失败：{}", stderr));
            }
            parse_agy_usage_output(&stdout)
                .ok_or_else(|| "未能解析 AGY 额度输出".to_string())?
        } else {
            self.rpc_call(env_id, "account/rateLimits/read", Some(json!({})), 15)
                .await?
        };
        if let Ok(rt) = self.get_runtime(env_id).await {
            let mut guard = rt.lock().await;
            guard.rate_limits = Some(res.clone());
        }
        Ok(res)
    }

    pub async fn list_models_unified(&self, env_id: &str) -> Result<Value, String> {
        if self.get_agent_kind(env_id).await? == AgentKind::Acp { return Ok(json!({"data":[]})); }
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, bin) = self.get_connected_profile(env_id).await?;
            let (code, stdout, stderr) =
                run_profile_command(&profile, &bin, &["models".to_string()], None).await?;
            if code != 0 {
                return Err(format!("读取 AGY 模型列表失败：{}", stderr));
            }
            return Ok(json!({ "data": parse_agy_models_output(&stdout) }));
        }
        self.rpc_call(env_id, "model/list", Some(json!({ "limit": 100 })), 15)
            .await
    }

    pub async fn list_mcp_unified(&self, env_id: &str) -> Result<Value, String> {
        if self.get_agent_kind(env_id).await? == AgentKind::Acp { return Ok(json!({"data":[]})); }
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, bin) = self.get_connected_profile(env_id).await?;
            let (code, stdout, _) = run_profile_command(
                &profile,
                &bin,
                &["mcp".to_string(), "list".to_string()],
                None,
            )
            .await?;
            if code != 0 {
                return Ok(json!({ "data": [] }));
            }
            return Ok(json!({ "data": parse_agy_mcp_list(&stdout) }));
        }
        self.rpc_call(env_id, "mcpServerStatus/list", Some(json!({ "limit": 100 })), 15)
            .await
    }

    pub async fn list_threads_unified(
        &self,
        env_id: &str,
        params: Value,
    ) -> Result<Value, String> {
        let agy = self.get_agent_kind(env_id).await? != AgentKind::Codex;
        let mut result = if agy {
            let rt = self.get_runtime(env_id).await?;
            let guard = rt.lock().await;
            if guard.profile.agent_kind == AgentKind::Acp && !guard.config.as_ref().is_some_and(|c| c["list"]==true && c["load"]==true) {
                let threads:Vec<_> = guard.agy_session_cwds.iter().map(|(id,cwd)| json!({
                    "id":id,"cwd":cwd,"name":null,"preview":"ACP 会话","createdAt":0,"updatedAt":0,
                    "status":{"type":if guard.agy_active_turns.contains_key(id) {"active"} else {"idle"}}
                })).collect();
                return Ok(json!({"data":threads}));
            }
            drop(guard);
            let res = self.rpc_call(env_id, "session/list", Some(json!({})), 20).await?;
            map_acp_sessions_to_threads(&res)
        } else {
            self.rpc_call(env_id, "thread/list", Some(params), 20).await?
        };
        let rt = self.get_runtime(env_id).await?;
        let mut guard = rt.lock().await;
        let projects = self.store.thread_projects(env_id)?;
        if let Some(arr) = result.get_mut("data").and_then(Value::as_array_mut) {
            for item in arr {
                let Some(id) = item["id"].as_str().map(str::to_owned) else { continue };
                if let Some(path) = projects.get(&id) {
                    item["cwd"] = json!(path);
                }
                if agy {
                    if let Some(cwd) = item["cwd"].as_str().filter(|p| !p.is_empty()) {
                        guard.agy_session_cwds.insert(id.clone(), cwd.to_owned());
                    }
                    if guard.agy_active_turns.contains_key(&id) {
                        item["status"] = json!({ "type": "active" });
                    }
                }
            }
        }
        Ok(result)
    }

    fn apply_project(&self, env: &str, thread: &mut Value) -> Result<(), String> {
        if let Some(id) = thread["id"].as_str() {
            if let Some(path) = self.store.thread_project(env, id)? {
                thread["cwd"] = json!(path);
            }
        }
        Ok(())
    }

    // 同一会话的加载、移动和发起任务互斥，其他会话仍可并行。
    async fn lock_thread(&self, env: &str, id: &str) -> Result<tokio::sync::OwnedMutexGuard<()>, String> {
        let rt = self.get_runtime(env).await?;
        let lock = rt.lock().await.thread_locks.entry(id.to_owned()).or_default().clone();
        Ok(lock.lock_owned().await)
    }

    pub async fn resume_thread(&self, env: &str, id: &str, params: Value) -> Result<Value, String> {
        let _lock = self.lock_thread(env, id).await?;
        self.check_project(env, id, &params)?;
        self.rpc_call(env, "thread/resume", Some(params), 25).await
    }

    fn check_project(&self, env: &str, id: &str, params: &Value) -> Result<(), String> {
        if let Some(path) = self.store.thread_project(env, id)? {
            if params.get("cwd").and_then(Value::as_str) != Some(path.as_str()) {
                return Err("会话所属项目已改变，请刷新后确认目录再发送".into());
            }
        }
        Ok(())
    }

    pub async fn move_thread_project(&self, env: &str, id: &str, cwd: &str) -> Result<(), String> {
        let path = validate_safe_path(cwd).map_err(|e| e.to_string())?;
        if id.trim().is_empty() || !path.starts_with('/') || path.split('/').any(|s| s == "..")
            || !self.store.list_projects(env)?.iter().any(|p| p.path == path)
        {
            return Err("请选择当前环境中已保存的项目".into());
        }
        let _lock = self.lock_thread(env, id).await?;
        let rt = self.get_runtime(env).await?;
        let profile = rt.lock().await.profile.clone();
        let (code, _, _) = run_profile_command(&profile, "pwd", &[], Some(&path)).await?;
        if code != 0 {
            return Err("目标目录不可访问".into());
        }
        if profile.agent_kind != AgentKind::Codex {
            {
                let guard = rt.lock().await;
                if guard.agy_active_turns.contains_key(id) {
                    return Err("请等待当前任务结束再移动会话".into());
                }
                if !guard.agy_session_cwds.contains_key(id) && self.store.thread_project(env, id)?.is_none() {
                    return Err("未找到会话，请刷新列表后重试".into());
                }
            }
            // ACP prompt 不携带 cwd，移动时须先在目标目录加载同一会话。
            self.read_thread_locked(env, id, true, Some(path.clone())).await?;
        } else {
            let result = self.read_thread_locked(env, id, false, None).await?;
            let thread = &result["thread"];
            if thread["id"] != id || thread["status"]["type"] == "active" || thread["status"] == "active" {
                return Err("会话不可用或正在执行，请稍后重试".into());
            }
        }
        self.store.set_thread_project(env, id, &path)?;
        if profile.agent_kind != AgentKind::Codex {
            rt.lock().await.agy_session_cwds.insert(id.to_owned(), path.clone());
        }
        self.emit(AppEvent::Notification {
            env_id: env.to_owned(),
            method: "feathercode/threadProjectChanged".into(),
            params: json!({"threadId": id, "cwd": path}),
        }).await;
        Ok(())
    }

    async fn enrich_turns_with_timestamps(
        &self,
        env_id: &str,
        thread_id: &str,
        agent_kind: AgentKind,
        turns: &mut [Value],
    ) {
        if turns.is_empty() {
            return;
        }
        // 1. 先合入 FeatherCode 本地 SQLite 记录的轮次时间（覆盖实时发送过的 Codex / AGY / ACP 轮次）
        if let Ok(saved) = self.store.list_turn_timestamps(env_id, thread_id) {
            if !saved.is_empty() {
                for (idx, turn) in turns.iter_mut().enumerate() {
                    let tid = turn.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    let idx_key = format!("idx:{}", idx);
                    let hit = saved.get(tid).or_else(|| saved.get(&idx_key));
                    if let (Some((st, end, dur)), Some(obj)) = (hit, turn.as_object_mut()) {
                        if obj.get("startedAt").and_then(|v| v.as_i64()).is_none() {
                            if let Some(v) = st {
                                obj.insert("startedAt".to_string(), json!(v));
                            }
                        }
                        if obj.get("completedAt").and_then(|v| v.as_i64()).is_none() {
                            if let Some(v) = end {
                                obj.insert("completedAt".to_string(), json!(v));
                            }
                        }
                        if obj.get("durationMs").and_then(|v| v.as_i64()).is_none() {
                            if let Some(v) = dur {
                                obj.insert("durationMs".to_string(), json!(v));
                            }
                        }
                    }
                }
            }
        }

        // 2. 对 AGY 历史会话，若仍有缺失时间戳的轮次，从该会话自身的 transcript_full.jsonl 读取精确起止时间
        let still_missing = turns.iter().any(|t| {
            t.get("startedAt").and_then(|v| v.as_i64()).is_none()
                || (t.get("status").and_then(|v| v.as_str()) != Some("inProgress")
                    && t.get("completedAt").and_then(|v| v.as_i64()).is_none())
        });
        let safe_session_id = !thread_id.is_empty()
            && thread_id.len() <= 128
            && thread_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if agent_kind == AgentKind::Agy && still_missing && safe_session_id {
            if let Ok(Some(profile)) = self.store.get_env_profile(env_id) {
                let raw_jsonl: Option<String> = if profile.kind == EnvKind::Local {
                    dirs::home_dir().and_then(|home| {
                        let p = home
                            .join(".gemini/antigravity-cli/brain")
                            .join(thread_id)
                            .join(".system_generated/logs/transcript_full.jsonl");
                        std::fs::read_to_string(p).ok()
                    })
                } else {
                    let script = r#"f="$HOME/.gemini/antigravity-cli/brain/$1/.system_generated/logs/transcript_full.jsonl"; [ -f "$f" ] && cat "$f""#;
                    run_profile_command(
                        &profile,
                        "sh",
                        &[
                            "-c".to_string(),
                            script.to_string(),
                            "--".to_string(),
                            thread_id.to_string(),
                        ],
                        None,
                    )
                    .await
                    .ok()
                    .and_then(|(code, out, _)| {
                        if code == 0 && !out.is_empty() {
                            Some(out)
                        } else {
                            None
                        }
                    })
                };
                if let Some(jsonl) = raw_jsonl {
                    let timings = parse_agy_transcript_turns(&jsonl);
                    apply_agy_transcript_timings(turns, &timings);
                }
            }
        }
    }

    pub async fn read_thread_unified(
        &self,
        env_id: &str,
        thread_id: &str,
        include_turns: bool,
    ) -> Result<Value, String> {
        let _lock = self.lock_thread(env_id, thread_id).await?;
        self.read_thread_locked(env_id, thread_id, include_turns, None).await
    }

    async fn read_thread_locked(
        &self,
        env_id: &str,
        thread_id: &str,
        include_turns: bool,
        target: Option<String>,
    ) -> Result<Value, String> {
        let agent_kind = self.get_agent_kind(env_id).await?;
        if agent_kind != AgentKind::Codex {
            let rt = self.get_runtime(env_id).await?;
            let (session, cwd, active_snapshot) = {
                let mut guard = rt.lock().await;
                let cwd = target.or(self.store.thread_project(env_id, thread_id)?)
                    .or_else(|| guard.agy_session_cwds.get(thread_id).cloned())
                    .or_else(|| guard.profile.default_cwd.clone())
                    .unwrap_or_else(|| "/".to_string());

                if guard.profile.agent_kind == AgentKind::Acp && !guard.config.as_ref().is_some_and(|c| c["load"]==true) && !guard.agy_active_turns.contains_key(thread_id) {
                    if guard.agy_session_cwds.get(thread_id)!=Some(&cwd){return Err("该 ACP 程序不支持移动会话".into());}
                    let turns = guard.agy_cached_turns.get(thread_id).ok_or("该 Agent 不支持恢复旧会话")?;
                    return Ok(json!({"thread":{"id":thread_id,"cwd":cwd,"turns":turns,"status":{"type":"idle"},"preview":"ACP 会话","createdAt":0,"updatedAt":0}}));
                }
                // 关键保护：AGY 执行 session/prompt 期间严禁发送 session/load（否则服务端会重置会话并强行取消正在运行的任务）
                if let Some(active_turn_id) = guard.agy_active_turns.get(thread_id).cloned() {
                    let mut turns = guard
                        .agy_cached_turns
                        .get(thread_id)
                        .cloned()
                        .unwrap_or_default();
                    if let Some(live_turn) = guard
                        .agy_live_collectors
                        .get(thread_id)
                        .and_then(|c| c.snapshot_turn(&active_turn_id, "inProgress", None, None))
                    {
                        turns.push(live_turn);
                    }
                    (guard.session.clone(), cwd, Some(turns))
                } else {
                    let collector = Arc::new(Mutex::new(AcpReplayCollector::with_scope(
                        Some(cwd.clone()),
                        Some(thread_id.to_string()),
                    )));
                    guard
                        .agy_replay_collectors
                        .insert(thread_id.to_string(), collector);
                    (guard.session.clone(), cwd, None)
                }
            };

            if let Some(mut turns) = active_snapshot {
                self.enrich_turns_with_timestamps(env_id, thread_id, agent_kind, &mut turns).await;
                return Ok(json!({
                    "thread": {
                        "id": thread_id,
                        "cwd": cwd,
                        "turns": turns,
                        "status": { "type": "active" }
                    }
                }));
            }

            let load_res = session
                .request(
                    "session/load",
                    Some(json!({
                        "sessionId": thread_id,
                        "cwd": cwd,
                        "mcpServers": []
                    })),
                    30,
                )
                .await;

            let collector = {
                let mut guard = rt.lock().await;
                guard.agy_replay_collectors.remove(thread_id)
            };

            let _ = load_res.map_err(|e| format!("加载 AGY 会话历史失败：{}", e.message))?;

            let mut turns = if let Some(c) = collector {
                let mut guard = c.lock().await;
                std::mem::replace(&mut *guard, AcpReplayCollector::new()).finish()
            } else {
                Vec::new()
            };
            self.enrich_turns_with_timestamps(env_id, thread_id, agent_kind, &mut turns).await;

            // 更新空闲历史缓存，供后续任务运行期间多端实时只读快照拼接
            {
                let mut guard = rt.lock().await;
                if !guard.agy_active_turns.contains_key(thread_id) {
                    guard
                        .agy_cached_turns
                        .insert(thread_id.to_string(), turns.clone());
                }
            }

            return Ok(json!({
                "thread": {
                    "id": thread_id,
                    "cwd": cwd,
                    "turns": turns,
                    "status": { "type": "idle" }
                }
            }));
        }

        let mut result = self.rpc_call(
            env_id,
            "thread/read",
            Some(json!({
                "threadId": thread_id,
                "includeTurns": include_turns
            })),
            25,
        )
        .await?;
        self.apply_project(env_id, &mut result["thread"])?;
        if let Some(turns_arr) = result.pointer_mut("/thread/turns").and_then(|v| v.as_array_mut()) {
            self.enrich_turns_with_timestamps(env_id, thread_id, AgentKind::Codex, turns_arr).await;
        }
        Ok(result)
    }

    /// 桌面和伴侣共用。Codex 可从已完成的指定轮次分支，AGY 只支持当前完整会话。
    pub async fn fork_thread_unified(
        &self,
        env_id: &str,
        thread_id: &str,
        last_turn_id: Option<&str>,
        mut params: serde_json::Map<String, Value>,
    ) -> Result<Value, String> {
        if thread_id.trim().is_empty() || last_turn_id.is_some_and(|id| id.trim().is_empty()) {
            return Err("分支缺少有效的会话或轮次 ID".into());
        }
        let _lock = self.lock_thread(env_id, thread_id).await?;
        if let Some(cwd) = self.store.thread_project(env_id, thread_id)? {
            if params.get("cwd").and_then(Value::as_str).is_some_and(|v| v != cwd) {
                return Err("会话项目已更改，请刷新后再分支".into());
            }
            params.insert("cwd".into(), json!(cwd));
        }
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            if last_turn_id.is_some() {
                return Err("AGY 仅支持从最新会话状态分支".into());
            }
            let rt = self.get_runtime(env_id).await?;
            let (session, cwd) = {
                let guard = rt.lock().await;
                if !guard.capabilities.supports_thread_fork {
                    return Err("当前 AGY 版本不支持会话分支".into());
                }
                if guard.agy_active_turns.contains_key(thread_id) {
                    return Err("请等待 AGY 当前任务结束后再分支".into());
                }
                let cwd = params.get("cwd").and_then(Value::as_str).map(str::to_owned)
                    .or_else(|| guard.agy_session_cwds.get(thread_id).cloned())
                    .or_else(|| guard.profile.default_cwd.clone())
                    .unwrap_or_else(|| "/".into());
                (guard.session.clone(), cwd)
            };
            let res = session
                .request(
                    "session/fork",
                    Some(json!({ "sessionId": thread_id, "cwd": cwd, "mcpServers": [] })),
                    25,
                )
                .await
                .map_err(|e| format!("AGY 分支失败：{}", e.message))?;
            let id = res.get("sessionId").and_then(Value::as_str)
                .filter(|id| !id.is_empty() && *id != thread_id)
                .ok_or("AGY 未返回独立的分支会话 ID")?;
            self.store.set_thread_project(env_id, id, &cwd)?;
            rt.lock().await.agy_session_cwds.insert(id.to_owned(), cwd.clone());
            // 通过正常的 session/load 读取新会话，避免把原会话缓存当作分支历史。
            let now = chrono::Utc::now().timestamp();
            return Ok(json!({ "thread": {
                "id": id, "forkedFromId": thread_id, "cwd": cwd, "name": null, "preview": "",
                "model": null, "reasoningEffort": null, "createdAt": now, "updatedAt": now,
                "status": { "type": "idle" }
            }}));
        }

        params.insert("threadId".into(), json!(thread_id));
        if let Some(id) = last_turn_id {
            params.insert("lastTurnId".into(), json!(id));
        }
        let mut result = self.rpc_call(env_id, "thread/fork", Some(Value::Object(params)), 25).await?;
        if let Some(expected) = last_turn_id {
            let id = result.pointer("/thread/id").and_then(Value::as_str)
                .filter(|id| !id.is_empty() && *id != thread_id)
                .ok_or("Codex 未返回独立的分支会话 ID")?;
            if result.pointer("/thread/turns").and_then(Value::as_array).is_none_or(Vec::is_empty) {
                result = self.read_thread_unified(env_id, id, true).await?;
            }
            verify_fork_boundary(&result, expected)?;
        }
        Ok(result)
    }

    pub async fn start_thread_unified(
        &self,
        env_id: &str,
        cwd: Option<String>,
        model: Option<String>,
        codex_params: Value,
    ) -> Result<Value, String> {
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let rt = self.get_runtime(env_id).await?;
            let (session, effective_cwd) = {
                let guard = rt.lock().await;
                let dir = cwd
                    .or_else(|| guard.profile.default_cwd.clone())
                    .unwrap_or_else(|| "/".to_string());
                (guard.session.clone(), dir)
            };
            if rt.lock().await.state!="connected"{return Err("环境未连接".into());}
            let res = session
                .request(
                    "session/new",
                    Some(json!({
                        "cwd": effective_cwd,
                        "mcpServers": []
                    })),
                    25,
                )
                .await
                .map_err(|e| format!("新建 ACP 会话失败：{}", e.message))?;
            let session_id = res
                .get("sessionId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "ACP session/new 未返回 sessionId".to_string())?
                .to_string();

            let custom = rt.lock().await.profile.agent_kind==AgentKind::Acp;
            if let Some(m) = model.filter(|s| !custom && !s.trim().is_empty()) {
                let _ = session
                    .request(
                        "session/set_model",
                        Some(json!({ "sessionId": session_id, "modelId": m })),
                        10,
                    )
                    .await;
            }

            self.store.set_thread_project(env_id, &session_id, &effective_cwd)?;
            {
                let mut guard = rt.lock().await;
                guard
                    .agy_session_cwds
                    .insert(session_id.clone(), effective_cwd.clone());
                guard
                    .agy_cached_turns
                    .insert(session_id.clone(), Vec::new());
            }

            let now = chrono::Utc::now().timestamp();
            let created = json!({
                "thread": {
                    "id": session_id,
                    "name": Value::Null,
                    "preview": "",
                    "cwd": effective_cwd,
                    "model": Value::Null,
                    "reasoningEffort": Value::Null,
                    "createdAt": now,
                    "updatedAt": now,
                    "status": { "type": "idle" },
                    "turns": []
                }
            });
            self.emit(AppEvent::Notification {
                env_id:env_id.to_string(),
                method:"thread/started".into(),
                params:created.clone(),
            }).await;
            return Ok(created);
        }

        self.rpc_call(env_id, "thread/start", Some(codex_params), 20)
            .await
    }

    pub async fn start_turn_unified(
        self: &Arc<Self>,
        env_id: &str,
        thread_id: &str,
        input: Vec<Value>,
        model: Option<String>,
        codex_params: Value,
    ) -> Result<Value, String> {
        let _lock = self.lock_thread(env_id, thread_id).await?;
        self.check_project(env_id, thread_id, &codex_params)?;
        if let Some(cwd)=codex_params["cwd"].as_str(){
            self.get_runtime(env_id).await?.lock().await.notice_paths.insert(thread_id.into(),cwd.into());
        }
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let rt = self.get_runtime(env_id).await?;
            let turn_id = format!("agy-turn-{}", Uuid::new_v4());

            // 读取用户对本轮显式设置的审批策略与沙箱模式，同步给 AGY ACP session/set_mode
            let approval_policy = codex_params
                .get("approvalPolicy")
                .and_then(|v| v.as_str())
                .unwrap_or("default");
            let sandbox_type = codex_params
                .get("sandboxPolicy")
                .and_then(|v| v.get("type"))
                .and_then(|v| v.as_str())
                .unwrap_or("default");
            let acp_mode = match approval_policy {
                "never" => "auto",
                "on-request" => "accept-edits",
                _ => "default",
            };
            let custom = self.get_agent_kind(env_id).await? == AgentKind::Acp;
            let explicit_full_auto = !custom &&
                approval_policy == "never" && sandbox_type == "dangerFullAccess";

            // 拼接 ACP prompt 数组并构造前端回显用 userMessage content（同时支持文本、文件引用与图片）
            let (prompt_blocks, display_content) = build_agy_prompt_blocks(&input)?;

            let started_at_secs = chrono::Utc::now().timestamp();
            let started_at_ms = chrono::Utc::now().timestamp_millis();
            let prompt_gen: u64 = 1;
            let session = {
                let mut guard = rt.lock().await;
                let scoped_cwd = self
                    .store
                    .thread_project(env_id, thread_id)
                    .ok()
                    .flatten()
                    .or_else(|| guard.agy_session_cwds.get(thread_id).cloned())
                    .or_else(|| guard.profile.default_cwd.clone());
                if guard.state!="connected" || guard.agy_active_turns.contains_key(thread_id) {
                    return Err("Agent 已断开或会话仍在运行，请稍后再试".into());
                }
                guard
                    .agy_active_turns
                    .insert(thread_id.to_string(), turn_id.clone());
                guard
                    .agy_prompt_gen
                    .insert(thread_id.to_string(), prompt_gen);
                let mut live = AcpReplayCollector::with_scope(
                    scoped_cwd,
                    Some(thread_id.to_string()),
                );
                live.set_started_at(started_at_secs);
                for block in &display_content {
                    match block.get("type").and_then(|v| v.as_str()) {
                        Some("text") => {
                            if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                                if !t.is_empty() {
                                    live.push_update(&json!({
                                        "sessionUpdate": "user_message_chunk",
                                        "content": { "type": "text", "text": t }
                                    }));
                                }
                            }
                        }
                        Some("image") => {
                            if let Some(url) = block.get("url").and_then(|v| v.as_str()) {
                                if let Some((mime_type, b64_data)) = parse_image_data_url(url) {
                                    live.push_update(&json!({
                                        "sessionUpdate": "user_message_chunk",
                                        "content": {
                                            "type": "image",
                                            "mimeType": mime_type,
                                            "data": b64_data
                                        }
                                    }));
                                }
                            }
                        }
                        _ => {}
                    }
                }
                guard
                    .agy_live_collectors
                    .insert(thread_id.to_string(), live);
                guard.session.clone()
            };

            if !custom {
                // 同步用户选择的权限模式到 AGY ACP（default / accept-edits / auto）
                let mode_result = session
                    .request(
                        "session/set_mode",
                        Some(json!({ "sessionId": thread_id, "modeId": acp_mode })),
                        10,
                    )
                    .await;
                // 切换失败时不能沿用上轮权限，尤其是从 auto 降级时。
                if mode_result.is_err() {
                    let mut guard = rt.lock().await;
                    guard.agy_active_turns.remove(thread_id);
                    guard.agy_prompt_gen.remove(thread_id);
                    guard.agy_live_collectors.remove(thread_id);
                    guard.agy_auto_approve_sessions.remove(thread_id);
                    return Err("无法确认权限模式，任务未发送".into());
                }
            }
            // 显式选择的模型不可用时保留草稿，不能悄悄换用其他模型发送。
            if let Some(m) = model.filter(|s| !custom && !s.trim().is_empty()) {
                if let Err(err) = session
                    .request(
                        "session/set_model",
                        Some(json!({ "sessionId": thread_id, "modelId": m })),
                        10,
                    )
                    .await
                {
                    let mut guard = rt.lock().await;
                    if guard.agy_active_turns.get(thread_id) == Some(&turn_id) {
                        guard.agy_active_turns.remove(thread_id);
                        guard.agy_prompt_gen.remove(thread_id);
                        guard.agy_live_collectors.remove(thread_id);
                        guard.agy_auto_approve_sessions.remove(thread_id);
                    }
                    return Err(format!("AGY 切换模型失败：{}", err.message));
                }
            }

            if explicit_full_auto {
                rt.lock().await.agy_auto_approve_sessions.insert(thread_id.to_string(), true);
            }

            // 立即推送 turn/started 与用户消息给前端（非阻塞）
            self.emit(AppEvent::Notification {
                env_id: env_id.to_string(),
                method: "turn/started".to_string(),
                params: json!({
                    "threadId": thread_id,
                    "turn": { "id": turn_id, "items": [], "status": "inProgress", "startedAt": started_at_secs }
                }),
            })
            .await;

            self.emit(AppEvent::Notification {
                env_id: env_id.to_string(),
                method: "item/completed".to_string(),
                params: json!({
                    "threadId": thread_id,
                    "turnId": turn_id,
                    "item": {
                        "id": format!("u-{}", turn_id),
                        "type": "userMessage",
                        "startedAtMs": started_at_ms,
                        "content": display_content
                    }
                }),
            })
            .await;

            // 在独立后台协程执行 ACP session/prompt，支持多环境/多会话并发运行与执行中实时追加 steering！
            self.spawn_agy_prompt_task(
                env_id.to_string(),
                thread_id.to_string(),
                turn_id.clone(),
                prompt_gen,
                started_at_secs,
                rt.clone(),
                session,
                prompt_blocks,
            );

            return Ok(json!({ "turn": { "id": turn_id, "status": "inProgress" } }));
        }

        self.rpc_call(env_id, "turn/start", Some(codex_params), 30)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_agy_prompt_task(
        self: &Arc<Self>,
        env_bg: String,
        tid_bg: String,
        turn_bg: String,
        my_gen: u64,
        started_at_secs: i64,
        rt_bg: Arc<Mutex<EnvRuntime>>,
        session: Arc<JsonRpcSession>,
        prompt_blocks: Vec<Value>,
    ) {
        let mgr = self.clone();
        tokio::spawn(async move {
            let start_instant = std::time::Instant::now();
            let res = session
                .request(
                    "session/prompt",
                    Some(json!({
                        "sessionId": tid_bg,
                        "prompt": prompt_blocks
                    })),
                    43200,
                )
                .await;

            let duration_ms = start_instant.elapsed().as_millis() as u64;
            let completed_at_secs = chrono::Utc::now().timestamp();
            let outcome = {
                let mut guard = rt_bg.lock().await;
                // 若执行中被更新一代的 steered session/prompt 接管，旧请求返回时静默退出，绝不误发 turn/completed
                let is_current_owner = guard.agy_active_turns.get(&tid_bg) == Some(&turn_bg)
                    && guard.agy_prompt_gen.get(&tid_bg) == Some(&my_gen);
                if !is_current_owner {
                    None
                } else {
                    guard.agy_active_turns.remove(&tid_bg);
                    guard.agy_prompt_gen.remove(&tid_bg);
                    guard.agy_auto_approve_sessions.remove(&tid_bg);
                    let mut live_opt = guard.agy_live_collectors.remove(&tid_bg);
                    if let Some(live) = live_opt.as_mut() {
                        live.set_completed_at(completed_at_secs);
                    }
                    let has_text = live_opt
                        .as_ref()
                        .and_then(|live| live.snapshot_turn(&turn_bg, "completed", None, None))
                        .map(|turn| turn_has_agent_text(&turn))
                        .unwrap_or(false);
                    let (status, msg) = classify_agy_prompt_outcome(
                        res.as_ref().map_err(|e| e.message.as_str()),
                        has_text,
                    );
                    if let Some(live) = live_opt {
                        if let Some(done_turn) = live.snapshot_turn(
                            &turn_bg,
                            status,
                            Some(duration_ms),
                            msg.as_deref(),
                        ) {
                            guard
                                .agy_cached_turns
                                .entry(tid_bg.clone())
                                .or_default()
                                .push(done_turn);
                        }
                    }
                    Some((has_text, status, msg))
                }
            };

            let Some((has_agent_text, final_status, err_msg)) = outcome else {
                return;
            };

            if let Ok(val) = &res {
                let stop = val
                    .get("stopReason")
                    .and_then(|v| v.as_str())
                    .unwrap_or("end_turn");
                if !has_agent_text || (stop != "end_turn" && stop != "cancelled") {
                    mgr.diagnostics.warn(
                        "agy",
                        Some(&env_bg),
                        format!(
                            "AGY 轮次结束异常/无正文（stopReason={}, hasAgentText={}, durationMs={}）",
                            stop, has_agent_text, duration_ms
                        ),
                    );
                }
            }

            let mut turn_payload = json!({
                "id": turn_bg,
                "status": final_status,
                "startedAt": started_at_secs,
                "completedAt": completed_at_secs,
                "durationMs": duration_ms
            });
            let _ = mgr.store.upsert_turn_timestamp(
                &env_bg,
                &tid_bg,
                &turn_bg,
                Some(started_at_secs),
                Some(completed_at_secs),
                Some(duration_ms as i64),
            );
            if let Some(msg) = err_msg {
                turn_payload["error"] = json!({ "message": msg });
            }
            mgr.emit(AppEvent::Notification {
                env_id: env_bg,
                method: "turn/completed".to_string(),
                params: json!({
                    "threadId": tid_bg,
                    "turn": turn_payload
                }),
            })
            .await;
        });
    }

    pub async fn active_turn_id(&self, env_id: &str, thread_id: &str) -> Option<String> {
        let rt = {
            let guard = self.runtimes.read().await;
            guard.get(env_id).cloned()
        }?;
        let (kind, agy_active) = {
            let guard = rt.lock().await;
            (
                guard.profile.agent_kind.clone(),
                guard.agy_active_turns.get(thread_id).cloned(),
            )
        };
        if kind != AgentKind::Codex {
            return agy_active;
        }
        // Codex：尝试读取会话轮次状态查找 inProgress 轮次
        let val = self.read_thread_unified(env_id, thread_id, true).await.ok()?;
        val.pointer("/thread/turns")
            .and_then(|v| v.as_array())
            .and_then(|turns| {
                turns.iter().rev().find_map(|t| {
                    if t.get("status").and_then(|s| s.as_str()) == Some("inProgress") {
                        t.get("id").and_then(|id| id.as_str()).map(str::to_string)
                    } else {
                        None
                    }
                })
            })
    }

    pub async fn steer_turn_unified(
        self: &Arc<Self>,
        env_id: &str,
        thread_id: &str,
        expected_turn_id: &str,
        input: Vec<Value>,
    ) -> Result<Value, String> {
        match self.get_agent_kind(env_id).await? {
            AgentKind::Codex => {
                self.rpc_call(
                    env_id,
                    "turn/steer",
                    Some(json!({
                        "threadId": thread_id,
                        "expectedTurnId": expected_turn_id,
                        "input": input
                    })),
                    30,
                )
                .await
            }
            AgentKind::Agy => {
                // 官方 `agy acp` 原生支持在运行中再次发送 `session/prompt` 实时追加指令（steering）
                let rt = self.get_runtime(env_id).await?;
                let (prompt_blocks, display_content) = build_agy_prompt_blocks(&input)?;
                if prompt_blocks.is_empty() {
                    return Err("追加指令内容不能为空".to_string());
                }
                let now_secs = chrono::Utc::now().timestamp();
                let now_ms = chrono::Utc::now().timestamp_millis();
                let (active_turn_id, next_gen, session, user_item) = {
                    let mut guard = rt.lock().await;
                    if guard.state != "connected" {
                        return Err("Agent 已断开，请重新连接".to_string());
                    }
                    let Some(active_turn_id) = guard.agy_active_turns.get(thread_id).cloned() else {
                        return Err("当前没有正在执行的轮次".to_string());
                    };
                    let next_gen = guard.agy_prompt_gen.get(thread_id).copied().unwrap_or(1) + 1;
                    guard.agy_prompt_gen.insert(thread_id.to_string(), next_gen);
                    let user_item = json!({
                        "id": format!("u-{}-g{}", active_turn_id, next_gen),
                        "type": "userMessage",
                        "startedAtMs": now_ms,
                        "content": display_content
                    });
                    if let Some(live) = guard.agy_live_collectors.get_mut(thread_id) {
                        live.push_steered_user_message(user_item.clone());
                    }
                    (active_turn_id, next_gen, guard.session.clone(), user_item)
                };

                // 立即向桌面端与 iOS 端同步展示这条实时追加消息，实现双端零延迟可见
                self.emit(AppEvent::Notification {
                    env_id: env_id.to_string(),
                    method: "item/completed".to_string(),
                    params: json!({
                        "threadId": thread_id,
                        "turnId": active_turn_id,
                        "item": user_item
                    }),
                })
                .await;

                self.spawn_agy_prompt_task(
                    env_id.to_string(),
                    thread_id.to_string(),
                    active_turn_id.clone(),
                    next_gen,
                    now_secs,
                    rt,
                    session,
                    prompt_blocks,
                );

                Ok(json!({
                    "turnId": active_turn_id,
                    "steered": true,
                    "generation": next_gen
                }))
            }
            AgentKind::Acp => {
                Err("当前自定义 ACP 暂不支持执行中实时追加，请使用排队发送".to_string())
            }
        }
    }

    pub async fn interrupt_turn_unified(
        &self,
        env_id: &str,
        thread_id: &str,
        turn_id: &str,
    ) -> Result<Value, String> {
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            self.rpc_notify(env_id, "session/cancel", Some(json!({ "sessionId": thread_id })))
                .await?;
            return Ok(json!({ "ok": true }));
        }
        self.rpc_call(
            env_id,
            "turn/interrupt",
            Some(json!({ "threadId": thread_id, "turnId": turn_id })),
            15,
        )
        .await
    }

    /// 读取目录（Codex 走官方 fs/readDirectory；AGY 走安全校验后的目录枚举）
    pub async fn read_directory(&self, env_id: &str, path: &str) -> Result<Value, String> {
        let safe_path = validate_safe_path(path).map_err(|e| e.to_string())?;
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, _) = self.get_connected_profile(env_id).await?;
            let (code, stdout, stderr) = run_profile_command(
                &profile,
                "ls",
                &["-1Ap".to_string(), safe_path],
                None,
            )
            .await?;
            if code != 0 {
                return Err(format!("读取目录失败：{}", stderr));
            }
            let entries: Vec<Value> = stdout
                .lines()
                .filter(|l| !l.trim().is_empty())
                .map(|line| {
                    let is_dir = line.ends_with('/');
                    let name = line.trim_end_matches('/');
                    json!({
                        "fileName": name,
                        "isDirectory": is_dir,
                        "isFile": !is_dir
                    })
                })
                .collect();
            return Ok(json!({ "entries": entries }));
        }
        self.rpc_call(env_id, "fs/readDirectory", Some(json!({ "path": safe_path })), 15)
            .await
    }

    /// 当点击正文中的相对路径/短文件名在工作区顶层不存在时，自动在工作区子目录（支持本机与 SSH /mnt/mac 映射、Codex fuzzyFileSearch）与 AGY 会话产物目录中安全定位真实文件
    pub async fn resolve_missing_preview_path(
        &self,
        env_id: &str,
        workspace_root: &str,
        target_path: &str,
        checked_path: &str,
        session_id: Option<&str>,
    ) -> Option<String> {
        let clean_root = workspace_root.trim().trim_end_matches('/');
        let raw = target_path.trim().replace('\\', "/");
        let raw = raw.strip_prefix("./").unwrap_or(&raw);
        let rel = if !raw.starts_with('/') && !raw.starts_with("~/") {
            raw.trim_start_matches('/').to_string()
        } else if !clean_root.is_empty() && clean_root != "/" {
            checked_path
                .replace('\\', "/")
                .strip_prefix(&format!("{}/", clean_root))
                .unwrap_or("")
                .trim_start_matches('/')
                .to_string()
        } else {
            String::new()
        };

        if rel.is_empty() || rel.contains("..") {
            return None;
        }
        let rel_norm = format!("/{}", rel);
        let basename = rel.rsplit('/').next().unwrap_or(&rel);
        if basename.is_empty() || basename.contains('\0') {
            return None;
        }

        // 1. Codex 环境优先使用官方 fuzzyFileSearch 定位子目录文件
        if matches!(self.get_agent_kind(env_id).await, Ok(AgentKind::Codex))
            && !clean_root.is_empty()
            && clean_root != "/"
        {
            if let Ok(resp) = self
                .rpc_call(
                    env_id,
                    "fuzzyFileSearch",
                    Some(json!({ "query": basename, "roots": [clean_root] })),
                    8,
                )
                .await
            {
                let mut candidates: Vec<String> = Vec::new();
                if let Some(arr) = resp.get("files").and_then(|v| v.as_array()) {
                    for entry in arr {
                        let p = entry
                            .get("path")
                            .or_else(|| entry.get("filePath"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if p.is_empty() {
                            continue;
                        }
                        let full = if p.starts_with('/') {
                            p.to_string()
                        } else {
                            format!("{}/{}", clean_root, p.trim_start_matches('/'))
                        };
                        candidates.push(full);
                    }
                }
                if let Some(exact) = candidates
                    .iter()
                    .find(|p| p.replace('\\', "/").ends_with(&rel_norm))
                    .or_else(|| {
                        candidates
                            .iter()
                            .find(|p| p.replace('\\', "/").ends_with(&format!("/{}", basename)))
                    })
                {
                    if crate::workspace::ensure_safe_preview_path("/", exact).is_ok() {
                        return Some(exact.clone());
                    }
                }
            }
        }

        let profile = self.store.get_env_profile(env_id).ok().flatten()?;
        let mut candidate_roots: Vec<String> = Vec::new();
        if !clean_root.is_empty() && clean_root != "/" {
            candidate_roots.push(clean_root.to_string());
            if profile.kind == EnvKind::Local {
                if let Some(rest) = clean_root.strip_prefix("/mnt/mac/Users/") {
                    candidate_roots.push(format!("/Users/{}", rest));
                }
            } else if let Some(rest) = clean_root.strip_prefix("/Users/") {
                candidate_roots.push(format!("/mnt/mac/Users/{}", rest));
            }
        }

        // 2. 本机环境：有限深度递归扫描工作区子目录 + AGY 会话产物目录
        if profile.kind == EnvKind::Local {
            fn walk_match(
                dir: &std::path::Path,
                depth: usize,
                rel_norm: &str,
                basename: &str,
                best_exact: &mut Option<String>,
                best_name: &mut Option<String>,
            ) {
                if depth > 7 || best_exact.is_some() {
                    return;
                }
                let Ok(rd) = std::fs::read_dir(dir) else {
                    return;
                };
                for entry in rd.flatten() {
                    let file_name = entry.file_name();
                    let name = file_name.to_string_lossy();
                    if matches!(
                        name.as_ref(),
                        ".git" | "node_modules" | "target" | "dist" | "dist-mobile" | ".next" | ".venv"
                    ) {
                        continue;
                    }
                    let path = entry.path();
                    if path.is_dir() {
                        walk_match(&path, depth + 1, rel_norm, basename, best_exact, best_name);
                        if best_exact.is_some() {
                            return;
                        }
                    } else if path.is_file() {
                        let p_str = path.to_string_lossy().replace('\\', "/");
                        if p_str.ends_with(rel_norm) {
                            *best_exact = Some(p_str);
                            return;
                        }
                        if best_name.is_none() && name.as_ref() == basename {
                            *best_name = Some(p_str);
                        }
                    }
                }
            }

            if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
                if let Some(home) = dirs::home_dir() {
                    for base_dir in [
                        home.join(".gemini/antigravity-cli/brain").join(sid),
                        home.join(".gemini/antigravity/brain").join(sid),
                    ] {
                        for sub in ["", "scratch"] {
                            let cand = if sub.is_empty() {
                                base_dir.join(&rel)
                            } else {
                                base_dir.join(sub).join(&rel)
                            };
                            if cand.is_file() {
                                let s = cand.to_string_lossy().into_owned();
                                if crate::workspace::ensure_safe_preview_path("/", &s).is_ok() {
                                    return Some(s);
                                }
                            }
                        }
                    }
                }
            }

            for root in &candidate_roots {
                let root_path = std::path::PathBuf::from(root);
                if !root_path.is_dir() {
                    continue;
                }
                let r_norm = rel_norm.clone();
                let b_name = basename.to_string();
                let found = tokio::task::spawn_blocking(move || {
                    let mut exact = None;
                    let mut by_name = None;
                    walk_match(&root_path, 0, &r_norm, &b_name, &mut exact, &mut by_name);
                    exact.or(by_name)
                })
                .await
                .ok()
                .flatten();
                if let Some(hit) = found {
                    if crate::workspace::ensure_safe_preview_path("/", &hit).is_ok() {
                        return Some(hit);
                    }
                }
            }
            return None;
        }

        // 3. SSH 远程环境：严格参数数组调用 find（兼容 /Users 与 /mnt/mac 挂载路径，绝不拼接 Shell）
        let pattern = format!("*{}", rel_norm);
        for root in &candidate_roots {
            let args = vec![
                root.clone(),
                "-maxdepth".to_string(),
                "7".to_string(),
                "-not".to_string(),
                "-path".to_string(),
                "*/.git/*".to_string(),
                "-not".to_string(),
                "-path".to_string(),
                "*/node_modules/*".to_string(),
                "-not".to_string(),
                "-path".to_string(),
                "*/target/*".to_string(),
                "-type".to_string(),
                "f".to_string(),
                "-path".to_string(),
                pattern.clone(),
                "-print".to_string(),
                "-quit".to_string(),
            ];
            if let Ok((0, out, _)) = run_profile_command(&profile, "find", &args, None).await {
                if let Some(hit) = out.lines().map(str::trim).find(|l| l.starts_with('/')) {
                    if crate::workspace::ensure_safe_preview_path("/", hit).is_ok() {
                        return Some(hit.to_string());
                    }
                }
            }
        }

        // 若带路径后缀未命中且为多段路径，降级按文件名唯一查找（如文档移动了上级目录）
        if rel.contains('/') {
            for root in &candidate_roots {
                let args = vec![
                    root.clone(),
                    "-maxdepth".to_string(),
                    "7".to_string(),
                    "-not".to_string(),
                    "-path".to_string(),
                    "*/.git/*".to_string(),
                    "-not".to_string(),
                    "-path".to_string(),
                    "*/node_modules/*".to_string(),
                    "-not".to_string(),
                    "-path".to_string(),
                    "*/target/*".to_string(),
                    "-type".to_string(),
                    "f".to_string(),
                    "-name".to_string(),
                    basename.to_string(),
                    "-print".to_string(),
                    "-quit".to_string(),
                ];
                if let Ok((0, out, _)) = run_profile_command(&profile, "find", &args, None).await {
                    if let Some(hit) = out.lines().map(str::trim).find(|l| l.starts_with('/')) {
                        if crate::workspace::ensure_safe_preview_path("/", hit).is_ok() {
                            return Some(hit.to_string());
                        }
                    }
                }
            }
        }

        // 4. SSH 远程 AGY 会话产物目录回退
        if let Some(sid) = session_id
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        {
            let probe_script = r#"for b in "$HOME/.gemini/antigravity-cli/brain/$1" "$HOME/.gemini/antigravity/brain/$1"; do for f in "$b/$2" "$b/scratch/$2"; do if [ -f "$f" ]; then printf '%s\n' "$f"; exit 0; fi; done; done; exit 1"#;
            if let Ok((0, out, _)) = run_profile_command(
                &profile,
                "sh",
                &[
                    "-c".to_string(),
                    probe_script.to_string(),
                    "--".to_string(),
                    sid.to_string(),
                    rel.clone(),
                ],
                None,
            )
            .await
            {
                if let Some(hit) = out.lines().map(str::trim).find(|l| l.starts_with('/')) {
                    if crate::workspace::ensure_safe_preview_path("/", hit).is_ok() {
                        return Some(hit.to_string());
                    }
                }
            }
        }

        None
    }

    /// 实时检查子 Agent 的执行进度与内容（同时支持 AGY transcript.jsonl 与 Codex thread/read）
    pub async fn inspect_subagent(
        &self,
        env_id: &str,
        parent_thread_id: Option<&str>,
        subagent_id: Option<&str>,
        log_path: Option<&str>,
        subagent_index: usize,
        role_hint: Option<&str>,
    ) -> Result<Value, String> {
        let agent_kind = self.get_agent_kind(env_id).await.unwrap_or(AgentKind::Agy);

        // 1. Codex 引擎：若存在子线程 ID，直接走官方 thread/read 解析实时步骤与最新回复
        if agent_kind == AgentKind::Codex {
            let Some(cid) = subagent_id.map(str::trim).filter(|s| !s.is_empty()) else {
                return Ok(json!({ "found": false }));
            };
            let raw = self.read_thread_unified(env_id, cid, true).await?;
            let turns = raw
                .pointer("/thread/turns")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut step_count = 0usize;
            let mut tool_call_count = 0usize;
            let mut latest_thinking = String::new();
            let mut latest_output = String::new();
            let mut current_action = String::new();
            let mut recent_events: Vec<Value> = Vec::new();
            let mut is_running = false;
            let mut has_error = false;

            for turn in &turns {
                let st = turn.get("status").and_then(|v| v.as_str()).unwrap_or("");
                if st == "inProgress" {
                    is_running = true;
                } else if st == "failed" {
                    has_error = true;
                }
                if let Some(items) = turn.get("items").and_then(|v| v.as_array()) {
                    for it in items {
                        step_count += 1;
                        let itype = it.get("type").and_then(|v| v.as_str()).unwrap_or("");
                        match itype {
                            "reasoning" => {
                                if let Some(s) = it.get("summary").and_then(|v| v.as_array()).and_then(|a| a.last()).and_then(|v| v.as_str()) {
                                    latest_thinking = s.chars().take(420).collect();
                                    current_action = format!("思考 · {}", s.chars().take(80).collect::<String>());
                                    recent_events.push(json!({ "kind": "thinking", "title": "思考分析", "detail": s.chars().take(90).collect::<String>(), "time": "" }));
                                }
                            }
                            "commandExecution" => {
                                tool_call_count += 1;
                                let cmd = it.get("command").and_then(|v| v.as_str()).unwrap_or("执行命令");
                                let title = format!("命令 · {}", cmd.chars().take(60).collect::<String>());
                                current_action = title.clone();
                                recent_events.push(json!({ "kind": "tool", "title": title, "detail": "", "time": "" }));
                            }
                            "fileChange" => {
                                tool_call_count += 1;
                                let n = it.get("changes").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(1);
                                let title = format!("修改 {} 个文件", n);
                                current_action = title.clone();
                                recent_events.push(json!({ "kind": "tool", "title": title, "detail": "", "time": "" }));
                            }
                            "agentMessage" => {
                                if let Some(txt) = it.get("text").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                                    latest_output = txt.chars().take(1200).collect();
                                    recent_events.push(json!({ "kind": "message", "title": "执行汇报", "detail": txt.chars().take(100).collect::<String>(), "time": "" }));
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            if recent_events.len() > 10 {
                recent_events = recent_events.split_off(recent_events.len() - 10);
            }
            return Ok(json!({
                "found": true,
                "conversationId": cid,
                "logPath": Value::Null,
                "role": role_hint,
                "agentType": "codex",
                "model": raw.pointer("/thread/model"),
                "status": if is_running { "running" } else if has_error { "failed" } else { "completed" },
                "stepCount": step_count,
                "toolCallCount": tool_call_count,
                "currentAction": if current_action.is_empty() { Value::Null } else { json!(current_action) },
                "latestThinking": if latest_thinking.is_empty() { Value::Null } else { json!(latest_thinking) },
                "latestOutput": if latest_output.is_empty() { Value::Null } else { json!(latest_output) },
                "recentEvents": recent_events
            }));
        }

        // 2. AGY 引擎：必要时先从父会话 transcript 反查子 Agent 元数据，再读取子 Agent 的 transcript.jsonl
        let profile = self
            .store
            .get_env_profile(env_id)?
            .ok_or_else(|| "未找到指定的环境配置".to_string())?;

        let read_brain_transcript = |sid: &str| {
            let sid = sid.to_string();
            let prof = profile.clone();
            async move {
                let valid = !sid.is_empty()
                    && sid.len() <= 128
                    && sid
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
                if !valid {
                    return None;
                }
                if prof.kind == EnvKind::Local {
                    let home = dirs::home_dir()?;
                    for base in [
                        home.join(".gemini/antigravity-cli/brain").join(&sid),
                        home.join(".gemini/antigravity/brain").join(&sid),
                    ] {
                        for fname in ["transcript.jsonl", "transcript_full.jsonl"] {
                            let p = base.join(".system_generated/logs").join(fname);
                            if let Ok(meta) = tokio::fs::metadata(&p).await {
                                if let Ok(content) = tokio::fs::read_to_string(&p).await {
                                    let mtime = meta
                                        .modified()
                                        .ok()
                                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                        .map(|d| d.as_millis() as i64);
                                    return Some((p.to_string_lossy().into_owned(), content, mtime));
                                }
                            }
                        }
                    }
                    None
                } else {
                    let script = r#"for b in "$HOME/.gemini/antigravity-cli/brain/$1" "$HOME/.gemini/antigravity/brain/$1"; do for fn in transcript.jsonl transcript_full.jsonl; do f="$b/.system_generated/logs/$fn"; if [ -f "$f" ]; then printf 'PATH:%s\n' "$f"; tail -c 393216 "$f"; exit 0; fi; done; done; exit 1"#;
                    let (code, out, _) = run_profile_command(
                        &prof,
                        "sh",
                        &[
                            "-c".to_string(),
                            script.to_string(),
                            "--".to_string(),
                            sid,
                        ],
                        None,
                    )
                    .await
                    .ok()?;
                    if code != 0 || out.is_empty() {
                        return None;
                    }
                    let mut lines = out.splitn(2, '\n');
                    let first = lines.next().unwrap_or("");
                    let body = lines.next().unwrap_or("").to_string();
                    let p = first.strip_prefix("PATH:").unwrap_or("").trim().to_string();
                    Some((p, body, Some(chrono::Utc::now().timestamp_millis())))
                }
            }
        };

        let mut resolved_cid = subagent_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let mut resolved_log = log_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let mut resolved_role = role_hint
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let mut resolved_type: Option<String> = None;
        let mut resolved_model: Option<String> = None;
        let mut resolved_prompt: Option<String> = None;

        if (resolved_cid.is_none() && resolved_log.is_none()) || resolved_role.is_none() {
            if let Some(pid) = parent_thread_id.map(str::trim).filter(|s| !s.is_empty()) {
                if let Some((_, parent_txt, _)) = read_brain_transcript(pid).await {
                    if let Some(meta) = agy_adapter::find_subagent_in_parent_transcript(
                        &parent_txt,
                        subagent_index,
                        resolved_role.as_deref(),
                    ) {
                        if resolved_cid.is_none() {
                            resolved_cid = meta.get("conversationId").and_then(|v| v.as_str()).map(str::to_string);
                        }
                        if resolved_log.is_none() {
                            resolved_log = meta.get("logPath").and_then(|v| v.as_str()).map(str::to_string);
                        }
                        if resolved_role.is_none() {
                            resolved_role = meta.get("role").and_then(|v| v.as_str()).map(str::to_string);
                        }
                        resolved_type = meta.get("agentType").and_then(|v| v.as_str()).map(str::to_string);
                        resolved_model = meta.get("model").and_then(|v| v.as_str()).map(str::to_string);
                        resolved_prompt = meta.get("prompt").and_then(|v| v.as_str()).map(str::to_string);
                    }
                }
            }
        }

        let sub_data = if let Some(ref lp) = resolved_log {
            if let Ok(tailed) = self.tail_task_log(env_id, lp, 65_536).await {
                if tailed.get("exists").and_then(|v| v.as_bool()) == Some(true) {
                    Some((
                        tailed.get("path").and_then(|v| v.as_str()).unwrap_or(lp).to_string(),
                        tailed.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        tailed.get("modifiedAtMs").and_then(|v| v.as_i64()),
                    ))
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };

        let sub_data = match sub_data {
            Some(d) => Some(d),
            None => {
                if let Some(ref cid) = resolved_cid {
                    read_brain_transcript(cid).await
                } else {
                    None
                }
            }
        };

        let Some((final_path, body, mtime)) = sub_data else {
            return Ok(json!({
                "found": resolved_cid.is_some() || resolved_role.is_some(),
                "conversationId": resolved_cid,
                "logPath": resolved_log,
                "role": resolved_role,
                "agentType": resolved_type,
                "model": resolved_model,
                "prompt": resolved_prompt,
                "status": "running",
                "stepCount": 0,
                "toolCallCount": 0,
                "recentEvents": []
            }));
        };

        let mut parsed = agy_adapter::parse_subagent_transcript(&body, mtime);
        if let Some(obj) = parsed.as_object_mut() {
            obj.insert("found".to_string(), json!(true));
            obj.insert("conversationId".to_string(), json!(resolved_cid));
            obj.insert("logPath".to_string(), json!(if final_path.is_empty() { resolved_log } else { Some(final_path) }));
            if let Some(r) = resolved_role {
                obj.insert("role".to_string(), json!(r));
            }
            if let Some(t) = resolved_type {
                obj.insert("agentType".to_string(), json!(t));
            }
            if obj.get("model").map(|v| v.is_null()).unwrap_or(true) {
                if let Some(m) = resolved_model {
                    obj.insert("model".to_string(), json!(m));
                }
            }
            if let Some(p) = resolved_prompt {
                obj.insert("prompt".to_string(), json!(p));
            }
            obj.insert("updatedAtMs".to_string(), json!(mtime));
        }
        Ok(parsed)
    }

    /// 读取文件原始字节（Codex 走 fs/readFile；AGY 本地直接读文件、SSH 走无损 base64，限 15MB）
    /// 安全读取后台任务日志文件的末尾字节（本机直接 Seek 读取，SSH 远程参数数组调用 tail），支持实时 Live Tail
    pub async fn tail_task_log(
        &self,
        env_id: &str,
        raw_path: &str,
        max_bytes: usize,
    ) -> Result<Value, String> {
        use tokio::io::{AsyncReadExt, AsyncSeekExt};

        let (checked, _) = self.preview_target(env_id, "/", raw_path).await?;
        let lower = checked.to_ascii_lowercase();
        let allowed_ext = lower.ends_with(".log") || lower.ends_with(".txt") || lower.ends_with(".jsonl");
        let allowed_dir = lower.contains("/.gemini/")
            || lower.contains("/.system_generated/")
            || lower.starts_with("/tmp/")
            || lower.starts_with("/private/tmp/")
            || lower.starts_with("/var/folders/")
            || lower.starts_with("/private/var/folders/")
            || lower.contains("/logs/");
        if !allowed_ext || !allowed_dir {
            return Err("仅支持跟踪受控任务日志（.log / .txt）".to_string());
        }

        let limit = max_bytes.clamp(1024, 65_536);
        let profile = self
            .store
            .get_env_profile(env_id)?
            .ok_or_else(|| "未找到指定的环境配置".to_string())?;

        if profile.kind == EnvKind::Local {
            let effective_path = if tokio::fs::try_exists(&checked).await.unwrap_or(false) {
                checked.clone()
            } else if let Some(rest) = checked.strip_prefix("/mnt/mac/Users/") {
                format!("/Users/{}", rest)
            } else {
                checked.clone()
            };
            let meta = match tokio::fs::metadata(&effective_path).await {
                Ok(m) => m,
                Err(_) => {
                    return Ok(json!({
                        "path": effective_path,
                        "content": "",
                        "totalBytes": 0,
                        "truncated": false,
                        "modifiedAtMs": Value::Null,
                        "exists": false
                    }));
                }
            };
            let total_bytes = meta.len();
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);
            let mut file = tokio::fs::File::open(&effective_path)
                .await
                .map_err(|e| format!("读取任务日志失败：{}", e))?;
            let truncated = total_bytes > limit as u64;
            if truncated {
                let offset = total_bytes.saturating_sub(limit as u64);
                file.seek(std::io::SeekFrom::Start(offset))
                    .await
                    .map_err(|e| format!("定位任务日志末尾失败：{}", e))?;
            }
            let mut buf = Vec::with_capacity((total_bytes as usize).min(limit));
            file.read_to_end(&mut buf)
                .await
                .map_err(|e| format!("读取任务日志失败：{}", e))?;
            let mut text = String::from_utf8_lossy(&buf).into_owned();
            // 若从中间字节截断，丢弃第一行残缺片段避免乱码
            if truncated {
                if let Some(pos) = text.find('\n') {
                    text = text[pos + 1..].to_string();
                }
            }
            return Ok(json!({
                "path": effective_path,
                "content": text,
                "totalBytes": total_bytes,
                "truncated": truncated,
                "modifiedAtMs": modified_ms,
                "exists": true
            }));
        }

        // SSH 远程环境：严格使用参数数组调用 tail -c，禁止任何 Shell 拼接
        let limit_str = limit.to_string();
        let (code, stdout, _stderr) = run_profile_command(
            &profile,
            "tail",
            &["-c".to_string(), limit_str.clone(), checked.clone()],
            None,
        )
        .await?;
        if code != 0 {
            if let Some(rest) = checked.strip_prefix("/Users/") {
                let vm_path = format!("/mnt/mac/Users/{}", rest);
                let (c2, o2, _) = run_profile_command(
                    &profile,
                    "tail",
                    &["-c".to_string(), limit_str, vm_path.clone()],
                    None,
                )
                .await?;
                if c2 == 0 {
                    let truncated = o2.len() >= limit;
                    let text = if truncated {
                        o2.find('\n').map(|p| o2[p + 1..].to_string()).unwrap_or(o2)
                    } else {
                        o2
                    };
                    return Ok(json!({
                        "path": vm_path,
                        "content": text,
                        "totalBytes": text.len(),
                        "truncated": truncated,
                        "modifiedAtMs": chrono::Utc::now().timestamp_millis(),
                        "exists": true
                    }));
                }
            }
            return Ok(json!({
                "path": checked,
                "content": "",
                "totalBytes": 0,
                "truncated": false,
                "modifiedAtMs": Value::Null,
                "exists": false
            }));
        }
        let truncated = stdout.len() >= limit;
        let text = if truncated {
            stdout
                .find('\n')
                .map(|p| stdout[p + 1..].to_string())
                .unwrap_or(stdout)
        } else {
            stdout
        };
        Ok(json!({
            "path": checked,
            "content": text,
            "totalBytes": text.len(),
            "truncated": truncated,
            "modifiedAtMs": chrono::Utc::now().timestamp_millis(),
            "exists": true
        }))
    }

    pub async fn read_file_bytes(&self, env_id: &str, path: &str) -> Result<Vec<u8>, String> {
        let safe_path = validate_safe_path(path).map_err(|e| e.to_string())?;
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, _) = self.get_connected_profile(env_id).await?;
            if profile.kind == EnvKind::Local {
                let effective_path = if tokio::fs::try_exists(&safe_path).await.unwrap_or(false) {
                    safe_path.clone()
                } else if let Some(rest) = safe_path.strip_prefix("/mnt/mac/Users/") {
                    format!("/Users/{}", rest)
                } else {
                    safe_path.clone()
                };
                let meta = tokio::fs::metadata(&effective_path)
                    .await
                    .map_err(|e| format!("读取文件失败：{}", e))?;
                if meta.len() > 15 * 1024 * 1024 {
                    return Err("文件超过 15 MB 预览上限，请使用系统应用打开".to_string());
                }
                return tokio::fs::read(&effective_path)
                    .await
                    .map_err(|e| format!("读取文件失败：{}", e));
            }
            // SSH 远程：使用 base64 保证图片/PDF/Office 二进制字节 100% 无损
            let (mut code, mut stdout, mut stderr) = run_profile_command(
                &profile,
                "base64",
                std::slice::from_ref(&safe_path),
                None,
            )
            .await?;
            if code != 0 {
                if let Some(rest) = safe_path.strip_prefix("/Users/") {
                    let vm_path = format!("/mnt/mac/Users/{}", rest);
                    let (c2, o2, e2) = run_profile_command(
                        &profile,
                        "base64",
                        &[vm_path],
                        None,
                    )
                    .await?;
                    if c2 == 0 {
                        code = c2;
                        stdout = o2;
                        stderr = e2;
                    }
                }
            }
            if code != 0 {
                return Err(format!("读取远程文件失败：{}", stderr));
            }
            let cleaned: String = stdout.chars().filter(|c| !c.is_whitespace()).collect();
            return BASE64
                .decode(&cleaned)
                .map_err(|e| format!("远程文件解码失败：{}", e));
        }

        let raw = self
            .rpc_call(env_id, "fs/readFile", Some(json!({ "path": safe_path })), 25)
            .await?;
        if let Some(b64) = raw.get("dataBase64").and_then(|v| v.as_str()) {
            let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
            return BASE64
                .decode(&cleaned)
                .map_err(|e| format!("文件内容解码失败：{}", e));
        }
        Ok(raw
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .as_bytes()
            .to_vec())
    }

    /// 读取文件内容（兼容旧调用方，返回 `{ dataBase64 }`）
    pub async fn read_file_content(&self, env_id: &str, path: &str) -> Result<Value, String> {
        let bytes = self.read_file_bytes(env_id, path).await?;
        Ok(json!({ "dataBase64": BASE64.encode(&bytes) }))
    }

    /// 在指定环境执行受控 argv 命令（Codex 走官方 command/exec；AGY 走安全本地/SSH argv）
    pub async fn exec_command_unified(
        &self,
        env_id: &str,
        cwd: &str,
        command: Vec<String>,
    ) -> Result<Value, String> {
        if command.is_empty() {
            return Err("命令不能为空".to_string());
        }
        let safe_cwd = validate_safe_path(cwd).map_err(|e| e.to_string())?;
        if self.get_agent_kind(env_id).await? != AgentKind::Codex {
            let (profile, _) = self.get_connected_profile(env_id).await?;
            let program = &command[0];
            let args = &command[1..];
            let (code, stdout, stderr) =
                run_profile_command(&profile, program, args, Some(&safe_cwd)).await?;
            return Ok(json!({
                "exitCode": code,
                "stdout": stdout,
                "stderr": stderr
            }));
        }
        self.rpc_call(
            env_id,
            "command/exec",
            Some(json!({
                "command": command,
                "cwd": safe_cwd,
                "timeoutMs": 30000,
                "outputBytesCap": 262144
            })),
            35,
        )
        .await
    }
}

/// 将 AGY ACP 推送的 `session/update` 翻译并转发为前端统一 `AppEvent`
async fn handle_agy_notification(
    mgr: &Arc<EnvironmentManager>,
    env_id: &str,
    runtime: &Arc<Mutex<EnvRuntime>>,
    notif: IncomingNotification,
) {
    if notif.method != "session/update" {
        return;
    }
    let session_id = notif
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let Some(update) = notif.params.get("update") else {
        return;
    };
    if session_id.is_empty() {
        return;
    }

    let kind = update
        .get("sessionUpdate")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    // 若当前正在执行 session/load 回放，先收入回放收集器而不重复发流式 delta；
    // 否则同时写入运行中实时快照收集器，供多端只读同步且无需触发 session/load。
    let (collector_opt, active_turn_id_opt, prompt_gen, scoped_cwd) = {
        let mut guard = runtime.lock().await;
        let cwd = mgr
            .store
            .thread_project(env_id, &session_id)
            .ok()
            .flatten()
            .or_else(|| guard.agy_session_cwds.get(&session_id).cloned())
            .or_else(|| guard.profile.default_cwd.clone());
        if let Some(collector) = guard.agy_replay_collectors.get(&session_id).cloned() {
            (Some(collector), None, 1u64, cwd)
        } else {
            // 运行中实时收集器跳过服务端回显的 user_message_chunk（提问与实时追加均已精确写入，防止重复或误切分轮次）
            if kind != "user_message_chunk" {
                if let Some(live) = guard.agy_live_collectors.get_mut(&session_id) {
                    live.push_update(update);
                }
            }
            (
                None,
                guard.agy_active_turns.get(&session_id).cloned(),
                guard.agy_prompt_gen.get(&session_id).copied().unwrap_or(1),
                cwd,
            )
        }
    };

    if let Some(collector) = collector_opt {
        collector.lock().await.push_update(update);
        return;
    }

    // 若当前没有活跃轮次，仅允许 usage_update 透传；忽略孤立的迟到步骤/思考/消息碎片，避免生成无提问的幽灵轮次
    let active_turn_id = match active_turn_id_opt {
        Some(tid) => tid,
        None if kind == "usage_update" => String::new(),
        None => return,
    };

    let msg_item_id = if prompt_gen <= 1 {
        format!("msg-{}", active_turn_id)
    } else {
        format!("msg-{}-g{}", active_turn_id, prompt_gen)
    };
    let reason_item_id = if prompt_gen <= 1 {
        format!("reason-{}", active_turn_id)
    } else {
        format!("reason-{}-g{}", active_turn_id, prompt_gen)
    };

    match kind {
        "agent_message_chunk" => {
            let delta = extract_acp_text(update);
            if !delta.is_empty() {
                mgr.emit(AppEvent::Notification {
                    env_id: env_id.to_string(),
                    method: "item/agentMessage/delta".to_string(),
                    params: json!({
                        "threadId": session_id,
                        "turnId": active_turn_id,
                        "itemId": msg_item_id,
                        "delta": delta
                    }),
                })
                .await;
            }
        }
        "agent_thought_chunk" => {
            let delta = extract_acp_text(update);
            if !delta.is_empty() {
                mgr.emit(AppEvent::Notification {
                    env_id: env_id.to_string(),
                    method: "item/reasoning/summaryTextDelta".to_string(),
                    params: json!({
                        "threadId": session_id,
                        "turnId": active_turn_id,
                        "itemId": reason_item_id,
                        "summaryIndex": 0,
                        "delta": delta
                    }),
                })
                .await;
            }
        }
        "tool_call" | "tool_call_update" => {
            if let Some(steps) = extract_acp_plan_steps(update) {
                mgr.emit(AppEvent::Notification {
                    env_id: env_id.to_string(),
                    method: "turn/plan/updated".to_string(),
                    params: json!({
                        "threadId": session_id,
                        "turnId": active_turn_id,
                        "explanation": Value::Null,
                        "plan": steps
                    }),
                })
                .await;
                return;
            }
            if is_acp_meta_tool(update) {
                return;
            }
            let mut item = map_acp_tool_call(update);
            if !filter_file_change_for_session(
                &mut item,
                scoped_cwd.as_deref(),
                Some(session_id.as_str()),
            ) {
                return;
            }
            let method = if item.get("status").and_then(|s| s.as_str()) == Some("completed") {
                "item/completed"
            } else {
                "item/started"
            };
            mgr.emit(AppEvent::Notification {
                env_id: env_id.to_string(),
                method: method.to_string(),
                params: json!({
                    "threadId": session_id,
                    "turnId": active_turn_id,
                    "item": item
                }),
            })
            .await;
        }
        "plan" => {
            if let Some(steps) = extract_acp_plan_steps(update) {
                mgr.emit(AppEvent::Notification {
                    env_id: env_id.to_string(),
                    method: "turn/plan/updated".to_string(),
                    params: json!({
                        "threadId": session_id,
                        "turnId": active_turn_id,
                        "explanation": Value::Null,
                        "plan": steps
                    }),
                })
                .await;
            }
        }
        "usage_update" => {
            let used = update.get("used").and_then(|v| v.as_i64()).unwrap_or(0);
            let size = update.get("size").and_then(|v| v.as_i64());
            mgr.emit(AppEvent::Notification {
                env_id: env_id.to_string(),
                method: "thread/tokenUsage/updated".to_string(),
                params: json!({
                    "threadId": session_id,
                    "turnId": active_turn_id,
                    "tokenUsage": {
                        "modelContextWindow": size,
                        "last": { "totalTokens": used, "inputTokens": used, "cachedInputTokens": 0, "outputTokens": 0 },
                        "total": { "totalTokens": used, "inputTokens": used, "cachedInputTokens": 0, "outputTokens": 0 }
                    }
                }),
            })
            .await;
        }
        _ => {}
    }
}

/// 解析标准 `data:image/<type>;base64,<payload>` URL，返回 `(mime_type, base64_data)`
pub fn parse_image_data_url(url: &str) -> Option<(&str, &str)> {
    let rest = url.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let mime = meta.strip_suffix(";base64")?;
    if !mime.starts_with("image/") || data.is_empty() {
        return None;
    }
    Some((mime, data))
}

fn turn_has_agent_text(turn: &Value) -> bool {
    turn.get("items")
        .and_then(|v| v.as_array())
        .map(|items| {
            items.iter().any(|it| {
                it.get("type").and_then(|v| v.as_str()) == Some("agentMessage")
                    && it
                        .get("text")
                        .and_then(|v| v.as_str())
                        .is_some_and(|t| !t.trim().is_empty())
            })
        })
        .unwrap_or(false)
}

/// 解析 AGY `session/prompt` 返回值与本轮是否输出正文，避免静默空结束或上限截断在 UI 上看起来像“卡死”
fn classify_agy_prompt_outcome(
    res: Result<&Value, &str>,
    has_agent_text: bool,
) -> (&'static str, Option<String>) {
    match res {
        Ok(val) => {
            let stop = val
                .get("stopReason")
                .and_then(|v| v.as_str())
                .unwrap_or("end_turn");
            match stop {
                "cancelled" => ("interrupted", None),
                "max_tokens" => (
                    "failed",
                    Some("AGY 已达单轮最大输出上限（max_tokens），未能继续回复。可发送「继续」或新建会话。".to_string()),
                ),
                "max_turn_requests" => (
                    "failed",
                    Some("AGY 已达单轮工具调用上限（max_turn_requests），任务已提前暂停。可发送「继续完成任务」。".to_string()),
                ),
                "refusal" => (
                    "failed",
                    Some("AGY 拒绝继续响应（refusal）。".to_string()),
                ),
                _ if !has_agent_text => (
                    "completed",
                    Some(format!(
                        "AGY 本轮已结束（stopReason={}），但未返回文本回复。若任务未完成，请重试或切换模型/新建会话。",
                        stop
                    )),
                ),
                _ => ("completed", None),
            }
        }
        Err(msg) => ("failed", Some(msg.to_string())),
    }
}

/// 从 AGY ACP `session/request_permission` 参数中提取允许放行的真实 optionId（优先 allow_once / allow_always）
fn pick_acp_allow_option_id(params: &Value) -> Option<String> {
    let options = params.get("options")?.as_array()?;
    let preferred_kinds = ["allow_once", "allow_always"];
    for kind in preferred_kinds {
        if let Some(opt) = options
            .iter()
            .find(|o| o.get("kind").and_then(|k| k.as_str()) == Some(kind))
        {
            if let Some(id) = opt.get("optionId").and_then(|v| v.as_str()) {
                return Some(id.to_string());
            }
        }
    }
    None
}

/// 账号信息脱敏：隐藏邮箱完整明文，绝不透出敏感 token 字段
pub fn sanitize_account_payload(mut val: Value) -> Value {
    if let Some(acct) = val.get_mut("account").and_then(|a| a.as_object_mut()) {
        if let Some(email) = acct.get("email").and_then(|e| e.as_str()).map(|s| s.to_string()) {
            acct.insert("emailMasked".to_string(), Value::String(mask_email(&email)));
            acct.remove("email");
        }
        acct.remove("accessToken");
        acct.remove("refreshToken");
        acct.remove("idToken");
        acct.remove("apiKey");
    }
    val
}

// 旧版服务端可能忽略 lastTurnId，不能把整段历史误当作指定轮次的分支。
fn verify_fork_boundary(result: &Value, expected: &str) -> Result<(), String> {
    let last_id = result.pointer("/thread/turns")
        .and_then(Value::as_array)
        .and_then(|turns| turns.last())
        .and_then(|turn| turn.get("id"))
        .and_then(Value::as_str);
    if last_id != Some(expected) {
        return Err("无法确认分支截止轮次，已保留原会话。请检查当前环境的 Codex 版本".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_binding_survives_refresh_reopen_and_is_scoped_to_environment() {
        let file = std::env::temp_dir().join(format!("projects-{}.db", Uuid::new_v4()));
        {
            let store = LocalStore::open(&file).unwrap();
            store.set_thread_project("ssh", "a", "/old").unwrap();
            store.set_thread_project("ssh", "a", "/linux/project").unwrap();
            store.set_thread_project("local", "a", "/mac/project").unwrap();
        }
        {
            let store = Arc::new(LocalStore::open(&file).unwrap());
            let manager = EnvironmentManager::new(Arc::new(DiagnosticsStore::new()), store.clone());
            let mut thread = json!({"id":"a","cwd":"/old","turns":[{"id":"one"}]});
            manager.apply_project("ssh", &mut thread).unwrap();
            assert_eq!(thread["cwd"], "/linux/project");
            assert!(manager.check_project("ssh", "a", &json!({"cwd": "/old"})).is_err());
            manager.check_project("ssh", "a", &thread).unwrap();
            assert_eq!(thread["turns"][0]["id"], "one");
            assert_eq!(store.thread_projects("ssh").unwrap()["a"], "/linux/project");
            manager.apply_project("local", &mut thread).unwrap();
            assert_eq!(thread["cwd"], "/mac/project");
            store.delete_env_profile("ssh").unwrap();
            assert!(store.thread_project("ssh","a").unwrap().is_none());
            assert!(store.thread_project("local","a").unwrap().is_some());
        }
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn fork_requires_the_selected_turn_at_the_end() {
        let response = json!({"thread":{"turns":[{"id":"first"},{"id":"last"}]}});
        assert!(verify_fork_boundary(&response, "last").is_ok());
        assert!(verify_fork_boundary(&response, "first").is_err());
        assert!(verify_fork_boundary(&json!({"thread":{"turns":[]}}), "first").is_err());
    }

    #[test]
    fn test_sanitize_account_payload_masks_email_and_strips_tokens() {
        let raw = json!({
            "account": {
                "type": "chatgpt",
                "email": "alice@example.com",
                "planType": "team",
                "accessToken": "secret_access",
                "refreshToken": "secret_refresh"
            }
        });
        let sanitized = sanitize_account_payload(raw);
        let acct = sanitized.get("account").unwrap();
        assert!(acct.get("email").is_none());
        assert_eq!(acct.get("emailMasked").unwrap().as_str(), Some("al***@example.com"));
        assert!(acct.get("accessToken").is_none());
        assert!(acct.get("refreshToken").is_none());
    }

    #[test]
    fn test_classify_agy_prompt_outcome_surfaces_stop_reasons_and_empty_turns() {
        let end_ok = json!({ "stopReason": "end_turn" });
        assert_eq!(classify_agy_prompt_outcome(Ok(&end_ok), true), ("completed", None));

        let (st, msg) = classify_agy_prompt_outcome(Ok(&end_ok), false);
        assert_eq!(st, "completed");
        assert!(msg.unwrap().contains("end_turn"));

        let max_tok = json!({ "stopReason": "max_tokens" });
        let (st, msg) = classify_agy_prompt_outcome(Ok(&max_tok), true);
        assert_eq!(st, "failed");
        assert!(msg.unwrap().contains("max_tokens"));

        let max_turns = json!({ "stopReason": "max_turn_requests" });
        let (st, msg) = classify_agy_prompt_outcome(Ok(&max_turns), false);
        assert_eq!(st, "failed");
        assert!(msg.unwrap().contains("max_turn_requests"));

        let cancelled = json!({ "stopReason": "cancelled" });
        assert_eq!(classify_agy_prompt_outcome(Ok(&cancelled), false), ("interrupted", None));

        let (st, msg) = classify_agy_prompt_outcome(Err("NOT_FOUND (code 404)"), false);
        assert_eq!(st, "failed");
        assert_eq!(msg.as_deref(), Some("NOT_FOUND (code 404)"));

        let turn_with_text = json!({ "items": [{ "type": "agentMessage", "text": "完成" }] });
        let turn_empty = json!({ "items": [{ "type": "commandExecution", "status": "completed" }] });
        assert!(turn_has_agent_text(&turn_with_text));
        assert!(!turn_has_agent_text(&turn_empty));
    }

    #[test]
    fn test_pick_acp_allow_option_id() {
        let params = json!({
            "sessionId": "s1",
            "options": [
                { "optionId": "deny", "kind": "reject_once" },
                { "optionId": "allow-1", "kind": "allow_once" },
                { "optionId": "allow-all", "kind": "allow_always" }
            ]
        });
        assert_eq!(pick_acp_allow_option_id(&params).as_deref(), Some("allow-1"));
        assert_eq!(pick_acp_allow_option_id(&json!({ "options": [] })), None);
    }

    #[test]
    fn test_parse_image_data_url_and_local_image_attachment_security() {
        assert_eq!(
            parse_image_data_url("data:image/png;base64,AAAA"),
            Some(("image/png", "AAAA"))
        );
        assert_eq!(parse_image_data_url("https://example.com/a.png"), None);
        assert_eq!(parse_image_data_url("data:text/plain;base64,AAAA"), None);

        // 有效 PNG 文件应能成功编码为 data URL
        let png_path = std::env::temp_dir().join(format!("fc-img-{}.png", Uuid::new_v4()));
        std::fs::write(&png_path, b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR").unwrap();
        let loaded = crate::commands::read_local_image_attachment_sync(png_path.to_str().unwrap())
            .expect("valid png should load");
        assert_eq!(loaded["mimeType"], "image/png");
        assert!(loaded["dataUrl"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        let _ = std::fs::remove_file(&png_path);

        // 伪装成 .png 的文本文件必须被魔数校验拒绝
        let fake_path = std::env::temp_dir().join(format!("fc-fake-{}.png", Uuid::new_v4()));
        std::fs::write(&fake_path, b"not a real png").unwrap();
        assert!(crate::commands::read_local_image_attachment_sync(fake_path.to_str().unwrap()).is_err());
        let _ = std::fs::remove_file(&fake_path);

        // 敏感凭证路径必须被拒绝
        assert!(crate::commands::read_local_image_attachment_sync("/Users/dev/.ssh/id_ed25519").is_err());
    }
}

#[tokio::test]
async fn generic_acp_v1_in_memory_session_and_permission() {
    use std::os::unix::fs::PermissionsExt;
    let dir=std::env::temp_dir().join(Uuid::new_v4().to_string());
    let store=Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
    let mut profile=store.get_env_profile("env-local-mac").unwrap().unwrap();
    let bin=dir.join("fake-agent");
    std::fs::write(&bin,r#"#!/usr/bin/python3 -u
import json,sys
def send(**kw):
 print(json.dumps(dict(jsonrpc="2.0",**kw)),flush=True)
for line in sys.stdin:
 msg=json.loads(line)
 method=msg["method"]
 if method=="initialize":
  send(id=msg["id"],result={"protocolVersion":1,"agentCapabilities":{}})
 elif method=="session/new":
  send(id=msg["id"],result={"sessionId":"abc"})
 elif method=="session/prompt":
  send(id=10,method="session/request_permission",params={"sessionId":"abc","options":[{"optionId":"no","kind":"reject_once","name":"No"}]})
  reply=json.loads(sys.stdin.readline())
  assert reply["result"]["outcome"]["optionId"]=="no"
  send(method="session/update",params={"sessionId":"abc","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"denied"}}})
  send(id=msg["id"],result={"stopReason":"end_turn"})
 else: raise AssertionError(method)
"#).unwrap();
    std::fs::set_permissions(&bin,std::fs::Permissions::from_mode(0o700)).unwrap();
    profile.agent_kind=AgentKind::Acp;
    profile.codex_path=Some(bin.to_string_lossy().to_string());
    profile.default_cwd=Some(dir.to_string_lossy().to_string());
    store.upsert_env_profile(&profile).unwrap();
    let mgr=Arc::new(EnvironmentManager::new(Arc::new(DiagnosticsStore::new()),store));
    let mut events=mgr.subscribe_events();
    let env=&profile.id;
    mgr.connect_env(&profile).await.unwrap();
    mgr.start_thread_unified(env,None,None,json!({})).await.unwrap();
    mgr.start_turn_unified(env,"abc",vec![json!({"type":"text","text":"test"})],None,json!({"cwd":profile.default_cwd})).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(4),async {
        loop {
            match events.recv().await.unwrap() {
                AppEvent::ServerRequest{request_id,..}=>{
                    mgr.respond_server_request(env,request_id,json!({"outcome":{"outcome":"selected","optionId":"no"}})).await.unwrap();
                    assert!(mgr.respond_server_request(env,json!(10),json!({})).await.is_err());
                },
                AppEvent::Notification{method,..} if method=="turn/completed"=>break,
                _=>()
            }
        }
    }).await.unwrap();
    assert_eq!(mgr.list_threads_unified(env,json!({})).await.unwrap()["data"][0]["id"],"abc");
    let history=mgr.read_thread_unified(env,"abc",true).await.unwrap();
    assert!(history.to_string().contains("denied"));
    mgr.disconnect_all().await;
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn agy_permissions_end_with_turn_and_failed_downgrade_blocks_prompt() {
    use std::os::unix::fs::PermissionsExt;

    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let store = Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
    let mut profile = store.get_env_profile("env-local-mac").unwrap().unwrap();
    let bin = dir.join("fake-agy");
    std::fs::write(&bin, r#"#!/usr/bin/python3 -u
import json,sys
if "acp" not in sys.argv or "--help" in sys.argv:
    sys.exit(0)
for line in sys.stdin:
    msg = json.loads(line)
    method = msg["method"]
    reply = {"jsonrpc":"2.0", "id":msg["id"]}
    if method == "initialize":
        reply["result"] = {"protocolVersion":1, "agentCapabilities":{}}
    elif method == "session/new":
        reply["result"] = {"sessionId":"chat"}
    elif method == "session/set_mode":
        if msg["params"]["modeId"] == "auto":
            reply["result"] = {}
        else:
            reply["error"] = {"code":-32602, "message":"mode unavailable"}
    elif method == "session/prompt":
        reply["result"] = {"stopReason":"end_turn"}
    else:
        raise AssertionError(method)
    print(json.dumps(reply), flush=True)
"#).unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700)).unwrap();
    profile.agent_kind = AgentKind::Agy;
    profile.codex_path = Some(bin.to_string_lossy().into_owned());
    profile.default_cwd = Some(dir.to_string_lossy().into_owned());
    store.upsert_env_profile(&profile).unwrap();
    let mgr = Arc::new(EnvironmentManager::new(Arc::new(DiagnosticsStore::new()), store));
    let mut events = mgr.subscribe_events();
    let env = &profile.id;
    mgr.connect_env(&profile).await.unwrap();
    mgr.start_thread_unified(env, None, None, json!({})).await.unwrap();
    let input = vec![json!({"type":"text","text":"test"})];
    let full = json!({"cwd":profile.default_cwd,"approvalPolicy":"never","sandboxPolicy":{"type":"dangerFullAccess"}});
    mgr.start_turn_unified(env, "chat", input.clone(), None, full).await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(4), async {
        loop {
            if let AppEvent::Notification { method, .. } = events.recv().await.unwrap() {
                if method == "turn/completed" {
                    break;
                }
            }
        }
    }).await.unwrap();
    let rt = mgr.get_runtime(env).await.unwrap();
    assert!(rt.lock().await.agy_auto_approve_sessions.is_empty());
    let err = mgr.start_turn_unified(env, "chat", input, None, json!({"cwd":profile.default_cwd})).await.unwrap_err();
    assert!(err.contains("任务未发送"));
    {
        let guard = rt.lock().await;
        assert!(guard.agy_active_turns.is_empty());
        assert!(guard.agy_live_collectors.is_empty());
        assert!(guard.agy_auto_approve_sessions.is_empty());
    }
    mgr.disconnect_all().await;
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn test_spawn_queue_dispatcher_works_outside_tokio_context() {
    let dir = std::env::temp_dir().join(format!("fc-qdisp-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
    let mgr = Arc::new(EnvironmentManager::new(
        Arc::new(DiagnosticsStore::new()),
        store,
    ));
    // 必须在普通同步线程（无 Tokio reactor 上下文，对应 Tauri setup 钩子）中不 panic
    mgr.spawn_queue_dispatcher();
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn test_tail_task_log_reads_tail_and_blocks_non_log_paths() {
    let dir = std::env::temp_dir().join(format!("fc-logtail-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
    let mgr = Arc::new(EnvironmentManager::new(
        Arc::new(DiagnosticsStore::new()),
        store,
    ));
    let log_file = dir.join("task-99.log");
    let mut big = String::new();
    for i in 0..300 {
        big.push_str(&format!("line-{:04}: build step output\n", i));
    }
    std::fs::write(&log_file, &big).unwrap();

    let tailed = mgr
        .tail_task_log("env-local-mac", log_file.to_str().unwrap(), 1024)
        .await
        .unwrap();
    assert_eq!(tailed["exists"], true);
    assert_eq!(tailed["truncated"], true);
    let content = tailed["content"].as_str().unwrap();
    assert!(content.contains("line-0299"));
    assert!(!content.contains("line-0001"));

    // 非日志文件与敏感凭证路径必须被拒绝
    assert!(mgr
        .tail_task_log("env-local-mac", "/Users/momo/.codex/auth.json", 1024)
        .await
        .is_err());
    assert!(mgr
        .tail_task_log("env-local-mac", "/Users/momo/secret.rs", 1024)
        .await
        .is_err());

    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn test_resolve_missing_preview_path_finds_nested_subdirectory_file() {
    let dir = std::env::temp_dir().join(format!("fc-nested-{}", uuid::Uuid::new_v4()));
    let nested = dir.join("zongwu-yingwang").join("策划");
    std::fs::create_dir_all(&nested).unwrap();
    let target_file = nested.join("设定与边界总览.md");
    let single_file = nested.join("第二十一章写作包-v1.md");
    std::fs::write(&target_file, "# 设定总览").unwrap();
    std::fs::write(&single_file, "# 写作包").unwrap();

    let store = Arc::new(LocalStore::open(&dir.join("test.db")).unwrap());
    let mgr = Arc::new(EnvironmentManager::new(
        Arc::new(DiagnosticsStore::new()),
        store,
    ));

    let root = dir.to_string_lossy().into_owned();
    let checked = format!("{}/策划/设定与边界总览.md", root);
    let hit = mgr
        .resolve_missing_preview_path("env-local-mac", &root, "策划/设定与边界总览.md", &checked, None)
        .await;
    assert_eq!(hit.as_deref(), Some(target_file.to_string_lossy().as_ref()));

    let hit2 = mgr
        .resolve_missing_preview_path(
            "env-local-mac",
            &root,
            "第二十一章写作包-v1.md",
            &format!("{}/第二十一章写作包-v1.md", root),
            None,
        )
        .await;
    assert_eq!(hit2.as_deref(), Some(single_file.to_string_lossy().as_ref()));

    std::fs::remove_dir_all(dir).unwrap();
}
