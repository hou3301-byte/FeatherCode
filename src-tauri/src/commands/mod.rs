use crate::codex::{EnvConnectionSnapshot, EnvironmentManager, QueuedTurnEntry, QueuedTurnView};
use crate::companion::{CompanionConfigPatch, CompanionGateway, CompanionStatus};
use crate::diagnostics::{DiagnosticEntry, DiagnosticsStore};
use crate::git::{get_file_git_diff, inspect_git_workspace, GitWorkspaceSnapshot};
use crate::protocol::AppEvent;
use crate::security::{validate_codex_binary_path, validate_safe_path, validate_ssh_host, validate_ssh_port, validate_ssh_user};
use crate::ssh::{list_ssh_config_hosts, EnvironmentProbeResult, SshHostEntry};
use crate::storage::{AgentKind, EnvKind, EnvProfile, LocalStore, ThreadLocalMeta, WorkspaceProject};
use crate::terminal::TerminalManager;
use crate::workspace::ensure_within_workspace;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;
use uuid::Uuid;

pub mod title;
pub mod workflow;
pub mod web_handoff;

pub struct HtmlPreviewStore {
    entries: Mutex<Vec<(String, Vec<u8>)>>,
}

impl Default for HtmlPreviewStore {
    fn default() -> Self {
        Self::new()
    }
}

impl HtmlPreviewStore {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(Vec::new()),
        }
    }

    pub fn insert(&self, html: String) -> String {
        let id = Uuid::new_v4().to_string();
        let bytes = html.into_bytes();
        if let Ok(mut list) = self.entries.lock() {
            list.push((id.clone(), bytes));
            while list.len() > 16 {
                list.remove(0);
            }
        }
        id
    }

    pub fn get(&self, id: &str) -> Option<Vec<u8>> {
        let list = self.entries.lock().ok()?;
        list.iter().find(|(k, _)| k == id).map(|(_, v)| v.clone())
    }
}

pub struct AppState {
    pub store: Arc<LocalStore>,
    pub manager: Arc<EnvironmentManager>,
    pub terminals: Arc<TerminalManager>,
    pub companion: Arc<CompanionGateway>,
    pub diagnostics: Arc<DiagnosticsStore>,
    pub html_previews: Arc<HtmlPreviewStore>,
}

/// 将前端要预览的 HTML 内容存入零端口内存缓存，返回独立 Origin 的 `fcpreview://` 地址
#[tauri::command]
pub fn register_html_preview(state: State<'_, AppState>, html: String) -> Result<String, String> {
    if html.len() > 5 * 1024 * 1024 {
        return Err("HTML 内容超过 5 MB 预览上限".to_string());
    }
    let id = state.html_previews.insert(html);
    Ok(format!("fcpreview://localhost/{}.html", id))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveEnvProfileInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: EnvKind,
    #[serde(default)]
    pub agent_kind: AgentKind,
    pub ssh_host: Option<String>,
    pub ssh_user: Option<String>,
    pub ssh_port: Option<u16>,
    pub codex_path: Option<String>,
    pub default_cwd: Option<String>,
    #[serde(default)]
    pub options: crate::storage::EnvironmentOptions,
    pub use_daemon_proxy: Option<bool>,
}

#[tauri::command]
pub async fn register_event_channel(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    on_event: Channel<AppEvent>,
) -> Result<(), String> {
    state
        .manager
        .set_event_channel(window.label().to_owned(), on_event.clone())
        .await;
    state.terminals.set_event_channel(on_event).await;
    Ok(())
}

#[tauri::command]
pub fn list_ssh_hosts() -> Vec<SshHostEntry> {
    list_ssh_config_hosts()
}

#[tauri::command]
pub fn list_env_profiles(state: State<'_, AppState>) -> Result<Vec<EnvProfile>, String> {
    state.store.list_env_profiles()
}

#[tauri::command]
pub fn save_env_profile(
    state: State<'_, AppState>,
    input: SaveEnvProfileInput,
) -> Result<EnvProfile, String> {
    if input.name.trim().is_empty() {
        return Err("环境名称不能为空".to_string());
    }
    let ssh_host = match (&input.kind, input.ssh_host.as_deref()) {
        (EnvKind::Ssh, Some(h)) => Some(validate_ssh_host(h).map_err(|e| e.to_string())?),
        (EnvKind::Ssh, None) => return Err("SSH 环境必须填写 Host 别名或主机名".to_string()),
        (EnvKind::Local, _) => None,
    };
    let ssh_user = match input.ssh_user.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(u) => Some(validate_ssh_user(u).map_err(|e| e.to_string())?),
        None => None,
    };
    let ssh_port = match input.ssh_port {
        Some(p) => Some(validate_ssh_port(p).map_err(|e| e.to_string())?),
        None => None,
    };
    let codex_path = match input.codex_path.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => Some(validate_codex_binary_path(p).map_err(|e| e.to_string())?),
        None => None,
    };
    let default_cwd = match input.default_cwd.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(p) => Some(validate_safe_path(p).map_err(|e| e.to_string())?),
        None => None,
    };

    let now = Utc::now().timestamp();
    let existing = input
        .id
        .as_deref()
        .and_then(|id| state.store.get_env_profile(id).ok().flatten());
    let profile = EnvProfile {
        id: existing
            .as_ref()
            .map(|e| e.id.clone())
            .unwrap_or_else(|| format!("env-{}", Uuid::new_v4())),
        name: input.name.trim().to_string(),
        kind: input.kind,
        agent_kind: input.agent_kind,
        ssh_host,
        ssh_user,
        ssh_port,
        codex_path,
        default_cwd,
        use_daemon_proxy: input.agent_kind == AgentKind::Codex && input.use_daemon_proxy.unwrap_or(false),
        options: input.options,
        created_at: existing.map(|e| e.created_at).unwrap_or(now),
        updated_at: now,
    };
    profile.validate_launch()?;
    if profile.agent_kind==AgentKind::Acp && profile.default_cwd.as_ref().is_none_or(|p|!p.starts_with('/')){
        return Err("通用 ACP 请填写默认项目绝对路径".into());
    }
    if let Some(old) = state.store.get_env_profile(&profile.id)? {
        if old.agent_kind != profile.agent_kind || old.ssh_user != profile.ssh_user ||
           old.ssh_host != profile.ssh_host || old.kind != profile.kind || old.ssh_port != profile.ssh_port ||
           old.options.codex_home != profile.options.codex_home ||
           (old.agent_kind == AgentKind::Acp && (old.codex_path != profile.codex_path || old.options.acp_args != profile.options.acp_args)) {
            return Err("切换主机、账号或 ACP 程序请新建环境，以隔离历史与定时任务".into());
        }
    }
    state.store.upsert_env_profile(&profile)?;
    Ok(profile)
}

#[tauri::command]
pub async fn delete_env_profile(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<(), String> {
    state.manager.disconnect_env(&env_id).await;
    state.store.delete_env_profile(&env_id)
}

#[tauri::command]
pub async fn probe_env_profile(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<EnvironmentProbeResult, String> {
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;
    Ok(state.manager.probe_env(&profile).await)
}

#[tauri::command]
pub async fn connect_env(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<EnvConnectionSnapshot, String> {
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;
    state.manager.connect_env(&profile).await
}

#[tauri::command]
pub async fn disconnect_env(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<(), String> {
    state.manager.disconnect_env(&env_id).await;
    Ok(())
}

#[tauri::command]
pub async fn get_env_snapshot(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Option<EnvConnectionSnapshot>, String> {
    Ok(state.manager.get_snapshot(&env_id).await)
}

// ==================== 账号、模型、额度、MCP、Skills、配置 ====================

#[tauri::command]
pub async fn refresh_rate_limits(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Value, String> {
    state.manager.refresh_rate_limits_unified(&env_id).await
}

#[tauri::command]
pub async fn list_models(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Value, String> {
    state.manager.list_models_unified(&env_id).await
}

#[tauri::command]
pub async fn list_mcp_servers(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Value, String> {
    state.manager.list_mcp_unified(&env_id).await
}

#[tauri::command]
pub async fn list_skills(
    state: State<'_, AppState>,
    env_id: String,
    cwd: Option<String>,
) -> Result<Value, String> {
    if state.manager.get_agent_kind(&env_id).await? != AgentKind::Codex {
        return Ok(json!({ "data": [] }));
    }
    let params = match cwd {
        Some(c) if !c.trim().is_empty() => {
            let safe = validate_safe_path(&c).map_err(|e| e.to_string())?;
            json!({ "cwds": [safe] })
        }
        _ => json!({}),
    };
    state
        .manager
        .rpc_call(&env_id, "skills/list", Some(params), 15)
        .await
}

#[tauri::command]
pub async fn read_codex_config(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Value, String> {
    state
        .manager
        .rpc_call(&env_id, "config/read", Some(json!({ "includeLayers": false })), 15)
        .await
}

// ==================== 会话 Thread 与轮次 Turn ====================

#[tauri::command]
pub async fn list_threads(
    state: State<'_, AppState>,
    env_id: String,
    cwd: Option<String>,
    search_term: Option<String>,
    archived: Option<bool>,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<Value, String> {
    let mut params = serde_json::Map::new();
    params.insert("limit".to_string(), json!(limit.unwrap_or(50)));
    params.insert("sortKey".to_string(), json!("updated_at"));
    params.insert("sortDirection".to_string(), json!("desc"));
    if let Some(c) = cwd.filter(|s| !s.trim().is_empty()) {
        let safe = validate_safe_path(&c).map_err(|e| e.to_string())?;
        params.insert("cwd".to_string(), json!(safe));
    }
    if let Some(q) = search_term.filter(|s| !s.trim().is_empty()) {
        params.insert("searchTerm".to_string(), json!(q));
    }
    if let Some(a) = archived {
        params.insert("archived".to_string(), json!(a));
    }
    if let Some(cur) = cursor.filter(|s| !s.trim().is_empty()) {
        params.insert("cursor".to_string(), json!(cur));
    }
    state
        .manager
        .list_threads_unified(&env_id, Value::Object(params))
        .await
}

#[tauri::command]
pub async fn read_thread(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    include_turns: Option<bool>,
) -> Result<Value, String> {
    state
        .manager
        .read_thread_unified(&env_id, &thread_id, include_turns.unwrap_or(true))
        .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartThreadInput {
    pub env_id: String,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub service_tier: Option<String>,
    pub approval_policy: Option<Value>,
    pub sandbox: Option<String>,
}

#[tauri::command]
pub async fn start_thread(
    state: State<'_, AppState>,
    input: StartThreadInput,
) -> Result<Value, String> {
    let mut params = serde_json::Map::new();
    let cwd_opt = input.cwd.clone().filter(|s| !s.trim().is_empty());
    let model_opt = input.model.clone().filter(|s| !s.trim().is_empty());
    if let Some(ref cwd) = cwd_opt {
        let safe = validate_safe_path(cwd).map_err(|e| e.to_string())?;
        params.insert("cwd".to_string(), json!(safe));
    }
    if let Some(ref model) = model_opt {
        params.insert("model".to_string(), json!(model));
    }
    if let Some(tier) = input.service_tier.filter(|s| !s.trim().is_empty()) {
        params.insert("serviceTier".to_string(), json!(tier));
    }
    if let Some(ap) = input.approval_policy {
        params.insert("approvalPolicy".to_string(), ap);
    }
    if let Some(sb) = input.sandbox.filter(|s| !s.trim().is_empty()) {
        params.insert("sandbox".to_string(), json!(sb));
    }
    state
        .manager
        .start_thread_unified(
            &input.env_id,
            cwd_opt,
            model_opt,
            Value::Object(params),
        )
        .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeThreadInput {
    pub env_id: String,
    pub thread_id: String,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub service_tier: Option<String>,
    pub approval_policy: Option<Value>,
    pub sandbox: Option<String>,
}

#[tauri::command]
pub async fn move_thread_project(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    cwd: String,
) -> Result<(), String> {
    state.manager.move_thread_project(&env_id, &thread_id, &cwd).await
}

#[tauri::command]
pub async fn resume_thread(
    state: State<'_, AppState>,
    input: ResumeThreadInput,
) -> Result<Value, String> {
    let mut params = serde_json::Map::new();
    params.insert("threadId".to_string(), json!(input.thread_id));
    if let Some(cwd) = input.cwd.filter(|s| !s.trim().is_empty()) {
        let safe = validate_safe_path(&cwd).map_err(|e| e.to_string())?;
        params.insert("cwd".to_string(), json!(safe));
    }
    if let Some(model) = input.model.filter(|s| !s.trim().is_empty()) {
        params.insert("model".to_string(), json!(model));
    }
    if let Some(tier) = input.service_tier.filter(|s| !s.trim().is_empty()) {
        params.insert("serviceTier".to_string(), json!(tier));
    }
    if let Some(ap) = input.approval_policy {
        params.insert("approvalPolicy".to_string(), ap);
    }
    if let Some(sb) = input.sandbox.filter(|s| !s.trim().is_empty()) {
        params.insert("sandbox".to_string(), json!(sb));
    }
    state
        .manager
        .resume_thread(&input.env_id, &input.thread_id, Value::Object(params))
        .await
}

/// 指定轮次创建新聊天，未指定时保留完整会话分支（侧边追问、写锁恢复）。
#[tauri::command]
pub async fn fork_thread(
    state: State<'_, AppState>,
    input: ResumeThreadInput,
    last_turn_id: Option<String>,
) -> Result<Value, String> {
    let mut params = serde_json::Map::new();
    if let Some(cwd) = input.cwd.filter(|s| !s.trim().is_empty()) {
        let safe = validate_safe_path(&cwd).map_err(|e| e.to_string())?;
        params.insert("cwd".to_string(), json!(safe));
    }
    if let Some(model) = input.model.filter(|s| !s.trim().is_empty()) {
        params.insert("model".to_string(), json!(model));
    }
    if let Some(tier) = input.service_tier.filter(|s| !s.trim().is_empty()) {
        params.insert("serviceTier".to_string(), json!(tier));
    }
    if let Some(ap) = input.approval_policy {
        params.insert("approvalPolicy".to_string(), ap);
    }
    if let Some(sb) = input.sandbox.filter(|s| !s.trim().is_empty()) {
        params.insert("sandbox".to_string(), json!(sb));
    }
    state
        .manager
        .fork_thread_unified(&input.env_id, &input.thread_id, last_turn_id.as_deref(), params)
        .await
}

#[tauri::command]
pub async fn rename_thread(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    name: String,
) -> Result<Value, String> {
    state
        .manager
        .rpc_call(
            &env_id,
            "thread/name/set",
            Some(json!({ "threadId": thread_id, "name": name })),
            15,
        )
        .await
}

#[tauri::command]
pub async fn archive_thread(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    archived: bool,
) -> Result<Value, String> {
    // AGY (ACP) 无原生归档 RPC，直接由前端本地按 envId 持久化归档状态
    if state.manager.get_agent_kind(&env_id).await? != AgentKind::Codex {
        return Ok(json!({ "localOnly": true, "archived": archived }));
    }
    let method = if archived {
        "thread/archive"
    } else {
        "thread/unarchive"
    };
    match state
        .manager
        .rpc_call(&env_id, method, Some(json!({ "threadId": thread_id })), 15)
        .await
    {
        Ok(val) => Ok(val),
        Err(err) => {
            // 新建尚未发消息落盘的空会话在 Codex 服务端尚未生成 rollout 文件，降级为本地归档
            let lower = err.to_lowercase();
            if lower.contains("rollout")
                || lower.contains("not found")
                || lower.contains("no such file")
                || lower.contains("does not exist")
                || lower.contains("not persisted")
            {
                Ok(json!({ "localOnly": true, "archived": archived, "reason": "unpersisted" }))
            } else {
                Err(err)
            }
        }
    }
}

#[tauri::command]
pub async fn compact_thread(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
) -> Result<Value, String> {
    state
        .manager
        .rpc_call(
            &env_id,
            "thread/compact/start",
            Some(json!({ "threadId": thread_id })),
            30,
        )
        .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartTurnInput {
    pub env_id: String,
    pub thread_id: String,
    pub input: Vec<Value>,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub service_tier: Option<String>,
    pub approval_policy: Option<Value>,
    pub sandbox_policy: Option<Value>,
}

#[tauri::command]
pub async fn start_turn(
    state: State<'_, AppState>,
    input: StartTurnInput,
) -> Result<Value, String> {
    let mut params = serde_json::Map::new();
    let model_opt = input.model.clone().filter(|s| !s.trim().is_empty());
    params.insert("threadId".to_string(), json!(input.thread_id));
    params.insert("input".to_string(), Value::Array(input.input.clone()));
    if let Some(cwd) = input.cwd.filter(|s| !s.trim().is_empty()) {
        let safe = validate_safe_path(&cwd).map_err(|e| e.to_string())?;
        params.insert("cwd".to_string(), json!(safe));
    }
    if let Some(ref model) = model_opt {
        params.insert("model".to_string(), json!(model));
    }
    if let Some(effort) = input.effort.filter(|s| !s.trim().is_empty()) {
        params.insert("effort".to_string(), json!(effort));
    }
    if let Some(tier) = input.service_tier.filter(|s| !s.trim().is_empty()) {
        params.insert("serviceTier".to_string(), json!(tier));
    }
    if let Some(ap) = input.approval_policy {
        params.insert("approvalPolicy".to_string(), ap);
    }
    if let Some(sp) = input.sandbox_policy {
        params.insert("sandboxPolicy".to_string(), sp);
    }
    state
        .manager
        .start_turn_unified(
            &input.env_id,
            &input.thread_id,
            input.input,
            model_opt,
            Value::Object(params),
        )
        .await
}

#[tauri::command]
pub async fn steer_turn(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    expected_turn_id: String,
    input: Vec<Value>,
) -> Result<Value, String> {
    state
        .manager
        .steer_turn_unified(&env_id, &thread_id, &expected_turn_id, input)
        .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueTurnInput {
    pub env_id: String,
    pub thread_id: String,
    pub text: String,
    pub input: Vec<Value>,
    pub image_count: usize,
    pub cwd: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub service_tier: Option<String>,
    pub approval_policy: Option<Value>,
    pub sandbox_policy: Option<Value>,
}

#[tauri::command]
pub async fn list_queued_messages(
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, Vec<QueuedTurnView>>, String> {
    Ok(state.manager.list_all_queued_views(None).await)
}

#[tauri::command]
pub async fn enqueue_turn_message(
    state: State<'_, AppState>,
    payload: EnqueueTurnInput,
) -> Result<Vec<QueuedTurnView>, String> {
    let entry = QueuedTurnEntry {
        id: format!("q-{}", Uuid::new_v4().simple()),
        text: payload.text,
        input: payload.input,
        image_count: payload.image_count,
        cwd: payload.cwd,
        model: payload.model,
        effort: payload.effort,
        service_tier: payload.service_tier,
        approval_policy: payload.approval_policy,
        sandbox_policy: payload.sandbox_policy,
        created_at: Utc::now().timestamp_millis(),
    };
    let (_, queue) = state
        .manager
        .enqueue_turn(&payload.env_id, &payload.thread_id, entry)
        .await;
    Ok(queue)
}

#[tauri::command]
pub async fn remove_queued_message(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    item_id: String,
) -> Result<Vec<QueuedTurnView>, String> {
    let (_, queue) = state
        .manager
        .remove_queued_turn(&env_id, &thread_id, &item_id)
        .await;
    Ok(queue)
}

#[tauri::command]
pub async fn send_queued_message_now(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    item_id: String,
    interrupt: bool,
) -> Result<Value, String> {
    state
        .manager
        .send_queued_turn_now(&env_id, &thread_id, &item_id, interrupt)
        .await
}

#[tauri::command]
pub async fn interrupt_turn(
    state: State<'_, AppState>,
    env_id: String,
    thread_id: String,
    turn_id: String,
) -> Result<Value, String> {
    state
        .manager
        .interrupt_turn_unified(&env_id, &thread_id, &turn_id)
        .await
}

#[tauri::command]
pub async fn respond_approval(
    state: State<'_, AppState>,
    env_id: String,
    request_id: Value,
    response: Value,
) -> Result<(), String> {
    state
        .manager
        .respond_server_request(&env_id, request_id, response)
        .await
}

// ==================== 工作区文件、搜索、Git、终端 ====================

#[tauri::command]
pub async fn workspace_read_dir(
    state: State<'_, AppState>,
    env_id: String,
    workspace_root: String,
    target_path: String,
) -> Result<Value, String> {
    let checked = ensure_within_workspace(&workspace_root, &target_path)?;
    state.manager.read_directory(&env_id, &checked).await
}

pub fn detect_file_preview_kind(path: &str, bytes: &[u8]) -> (&'static str, &'static str) {
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => return ("image", "image/png"),
        "jpg" | "jpeg" => return ("image", "image/jpeg"),
        "gif" => return ("image", "image/gif"),
        "webp" => return ("image", "image/webp"),
        "svg" => return ("image", "image/svg+xml"),
        "bmp" => return ("image", "image/bmp"),
        "ico" => return ("image", "image/x-icon"),
        "pdf" => return ("pdf", "application/pdf"),
        "docx" => {
            return (
                "binary",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        }
        "doc" => return ("binary", "application/msword"),
        "xlsx" => {
            return (
                "binary",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        }
        "xls" => return ("binary", "application/vnd.ms-excel"),
        "pptx" => {
            return (
                "binary",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            )
        }
        "ppt" => return ("binary", "application/vnd.ms-powerpoint"),
        "mp4" => return ("binary", "video/mp4"),
        "webm" => return ("binary", "video/webm"),
        "mov" => return ("binary", "video/quicktime"),
        "mp3" => return ("binary", "audio/mpeg"),
        "wav" => return ("binary", "audio/wav"),
        "m4a" => return ("binary", "audio/mp4"),
        "ogg" => return ("binary", "audio/ogg"),
        "flac" => return ("binary", "audio/flac"),
        "zip" | "tar" | "gz" | "7z" | "rar" | "dmg" | "pkg" | "sqlite" | "db" | "wasm"
        | "exe" | "dylib" => return ("binary", "application/octet-stream"),
        "html" | "htm" => return ("text", "text/html"),
        "csv" => return ("text", "text/csv"),
        "tsv" => return ("text", "text/tab-separated-values"),
        "json" => return ("text", "application/json"),
        "md" | "markdown" => return ("text", "text/markdown"),
        _ => {}
    }

    // 通过前 4KB 字节检测 NUL 字节或 PDF/ZIP 魔数，防止把未识别二进制文件当乱码展示
    let sample = &bytes[..bytes.len().min(4096)];
    if sample.starts_with(b"%PDF-") {
        return ("pdf", "application/pdf");
    }
    if sample.starts_with(b"\x89PNG\r\n\x1a\n") {
        return ("image", "image/png");
    }
    if sample.starts_with(b"\xFF\xD8\xFF") {
        return ("image", "image/jpeg");
    }
    if sample.len() >= 12 && &sample[..4] == b"RIFF" && &sample[8..12] == b"WEBP" {
        return ("image", "image/webp");
    }
    if sample.starts_with(b"GIF87a") || sample.starts_with(b"GIF89a") {
        return ("image", "image/gif");
    }
    if sample.contains(&0) {
        return ("binary", "application/octet-stream");
    }
    ("text", "text/plain")
}

/// 严格按魔数检测常见多模态模型支持的图片 MIME（防止将非图片本地文件编码泄露）
pub fn detect_attachment_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(b"\xFF\xD8\xFF") {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    None
}

pub const MAX_IMAGE_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;

pub fn read_local_image_attachment_sync(file_path: &str) -> Result<Value, String> {
    let safe_path = validate_safe_path(file_path).map_err(|e| e.to_string())?;
    let path = std::path::Path::new(&safe_path);
    let meta = std::fs::metadata(path).map_err(|e| format!("无法访问图片文件：{}", e))?;
    if !meta.is_file() {
        return Err("所选路径不是普通图片文件".to_string());
    }
    if meta.len() as usize > MAX_IMAGE_ATTACHMENT_BYTES {
        return Err("单张图片大小不能超过 10 MB".to_string());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("读取图片文件失败：{}", e))?;
    if bytes.len() > MAX_IMAGE_ATTACHMENT_BYTES {
        return Err("单张图片大小不能超过 10 MB".to_string());
    }
    let mime = detect_attachment_image_mime(&bytes)
        .ok_or_else(|| "仅支持 PNG、JPEG、WebP、GIF 格式的图片文件".to_string())?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("image")
        .to_string();
    let data_url = format!("data:{};base64,{}", mime, BASE64.encode(&bytes));
    Ok(json!({
        "path": safe_path,
        "name": name,
        "mimeType": mime,
        "sizeBytes": bytes.len(),
        "dataUrl": data_url
    }))
}

/// 读取用户通过拖拽或文件选择器指定的本机图片并转为 Data URL（仅限真实图片且 ≤ 10MB）
#[tauri::command]
pub async fn read_local_image_attachment(file_path: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || read_local_image_attachment_sync(&file_path))
        .await
        .map_err(|e| format!("读取图片任务异常：{}", e))?
}

pub const MAX_INLINE_PREVIEW_BYTES: usize = 25 * 1024 * 1024;

/// 判断二进制 MIME 类型是否支持前端内嵌预览（Word/PPT/Excel/音视频）
fn supports_inline_binary_preview(mime_type: &str) -> bool {
    matches!(
        mime_type,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            | "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            | "video/mp4"
            | "video/webm"
            | "video/quicktime"
            | "audio/mpeg"
            | "audio/wav"
            | "audio/mp4"
            | "audio/ogg"
            | "audio/flac"
    )
}

pub async fn read_workspace_preview_inner(
    manager: &EnvironmentManager,
    env_id: &str,
    workspace_root: &str,
    target_path: &str,
    include_binary_preview: bool,
) -> Result<Value, String> {
    read_workspace_preview_with_session(
        manager,
        env_id,
        workspace_root,
        target_path,
        include_binary_preview,
        None,
    )
    .await
}

pub async fn read_workspace_preview_with_session(
    manager: &EnvironmentManager,
    env_id: &str,
    workspace_root: &str,
    target_path: &str,
    include_binary_preview: bool,
    session_id: Option<&str>,
) -> Result<Value, String> {
    let (mut checked, artifact) = manager.preview_target(env_id, workspace_root, target_path).await?;

    // 若目标路径指向目录（如交付报告目录链接），自动返回目录文件清单供直接浏览与点开
    let looks_like_dir = artifact.is_none() && (target_path.trim().ends_with('/') ||
        std::path::Path::new(&checked).is_dir());
    let mut bytes_res = if let Some(bytes) = artifact {
        Ok(bytes)
    } else if looks_like_dir {
        Err("EISDIR".to_string())
    } else {
        manager.read_file_bytes(env_id, &checked).await
    };

    // 路径在工作区顶层不存在时，自动在工作区子目录（含 Codex 模糊搜索 / SSH find / Mac-VM 路径映射）与 AGY 会话产物目录回退定位
    if let Err(ref err) = bytes_res {
        let lower_err = err.to_ascii_lowercase();
        let is_missing = !looks_like_dir
            && (lower_err.contains("no such file")
                || lower_err.contains("enoent")
                || lower_err.contains("not found")
                || lower_err.contains("cannot find"));
        if is_missing {
            if let Some(resolved) = manager
                .resolve_missing_preview_path(
                    env_id,
                    workspace_root,
                    target_path,
                    &checked,
                    session_id,
                )
                .await
            {
                if let Ok(found_bytes) = manager.read_file_bytes(env_id, &resolved).await {
                    checked = resolved;
                    bytes_res = Ok(found_bytes);
                }
            }
        }
    }

    let bytes = match bytes_res {
        Ok(b) => b,
        Err(err) => {
            if looks_like_dir
                || err.contains("EISDIR")
                || err.contains("Is a directory")
                || err.contains("directory")
            {
                if let Ok(dir_val) = manager.read_directory(env_id, &checked).await {
                    let base = checked.trim_end_matches('/');
                    let mut entries: Vec<Value> = dir_val
                        .get("entries")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default()
                        .into_iter()
                        .filter_map(|e| {
                            let name = e.get("fileName").and_then(|v| v.as_str())?;
                            if name.starts_with('.') {
                                return None;
                            }
                            let is_dir = e
                                .get("isDirectory")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);
                            Some(json!({
                                "name": name,
                                "path": format!("{}/{}", base, name),
                                "isDirectory": is_dir
                            }))
                        })
                        .collect();
                    entries.sort_by(|a, b| {
                        let ad = a["isDirectory"].as_bool().unwrap_or(false);
                        let bd = b["isDirectory"].as_bool().unwrap_or(false);
                        bd.cmp(&ad).then_with(|| {
                            a["name"]
                                .as_str()
                                .unwrap_or("")
                                .cmp(b["name"].as_str().unwrap_or(""))
                        })
                    });
                    return Ok(json!({
                        "path": checked,
                        "fileKind": "directory",
                        "mimeType": "inode/directory",
                        "content": "",
                        "dataBase64": Value::Null,
                        "entries": entries,
                        "sizeBytes": 0,
                        "truncated": false
                    }));
                }
            }
            return Err(err);
        }
    };

    let (file_kind, mime_type) = detect_file_preview_kind(&checked, &bytes);

    match file_kind {
        "image" => {
            let too_large = bytes.len() > 12 * 1024 * 1024;
            Ok(json!({
                "path": checked,
                "fileKind": if too_large { "binary" } else { "image" },
                "mimeType": mime_type,
                "content": "",
                "dataBase64": if too_large { Value::Null } else { json!(BASE64.encode(&bytes)) },
                "sizeBytes": bytes.len(),
                "truncated": too_large
            }))
        }
        "pdf" => {
            let inline_ok = include_binary_preview && bytes.len() <= MAX_INLINE_PREVIEW_BYTES;
            Ok(json!({
                "path": checked,
                "fileKind": "pdf",
                "mimeType": mime_type,
                "content": "",
                "dataBase64": if inline_ok { json!(BASE64.encode(&bytes)) } else { Value::Null },
                "sizeBytes": bytes.len(),
                "truncated": include_binary_preview && !inline_ok
            }))
        }
        "binary" => {
            let inline_ok = include_binary_preview
                && supports_inline_binary_preview(mime_type)
                && bytes.len() <= MAX_INLINE_PREVIEW_BYTES;
            Ok(json!({
                "path": checked,
                "fileKind": "binary",
                "mimeType": mime_type,
                "content": "",
                "dataBase64": if inline_ok { json!(BASE64.encode(&bytes)) } else { Value::Null },
                "sizeBytes": bytes.len(),
                "truncated": include_binary_preview
                    && supports_inline_binary_preview(mime_type)
                    && bytes.len() > MAX_INLINE_PREVIEW_BYTES
            }))
        }
        _ => {
            // HTML 报告/可视化单文件常超过 256KB，放宽至 2MB 避免截断闭合标签导致白屏
            let max_text_bytes = if mime_type == "text/html" {
                2 * 1024 * 1024
            } else {
                262_144
            };
            let truncated = bytes.len() > max_text_bytes;
            let slice = if truncated { &bytes[..max_text_bytes] } else { &bytes[..] };
            let text = String::from_utf8_lossy(slice).into_owned();
            Ok(json!({
                "path": checked,
                "fileKind": "text",
                "mimeType": mime_type,
                "content": text,
                "dataBase64": Value::Null,
                "sizeBytes": bytes.len(),
                "truncated": truncated
            }))
        }
    }
}

#[tauri::command]
pub async fn workspace_read_file(
    state: State<'_, AppState>,
    env_id: String,
    workspace_root: String,
    target_path: String,
    session_id: Option<String>,
) -> Result<Value, String> {
    read_workspace_preview_with_session(
        &state.manager,
        &env_id,
        &workspace_root,
        &target_path,
        true,
        session_id.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn inspect_subagent(
    state: State<'_, AppState>,
    env_id: String,
    parent_thread_id: Option<String>,
    subagent_id: Option<String>,
    log_path: Option<String>,
    subagent_index: Option<usize>,
    role_hint: Option<String>,
) -> Result<Value, String> {
    state
        .manager
        .inspect_subagent(
            &env_id,
            parent_thread_id.as_deref(),
            subagent_id.as_deref(),
            log_path.as_deref(),
            subagent_index.unwrap_or(0),
            role_hint.as_deref(),
        )
        .await
}

#[tauri::command]
pub async fn tail_task_log(
    state: State<'_, AppState>,
    env_id: String,
    log_path: String,
    max_bytes: Option<usize>,
) -> Result<Value, String> {
    state
        .manager
        .tail_task_log(&env_id, &log_path, max_bytes.unwrap_or(16_384))
        .await
}

/// 使用 macOS 原生默认应用（Preview / Excel / Word / WPS / Numbers 等）打开本机或远程交付文件
#[tauri::command]
pub async fn open_file_in_system(
    state: State<'_, AppState>,
    env_id: String,
    workspace_root: String,
    target_path: String,
) -> Result<String, String> {
    let (checked, artifact) = state.manager.preview_target(&env_id, &workspace_root, &target_path).await?;
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;

    // 1. 优先尝试直接定位本机 Mac 对应路径（零拷贝打开原文件）
    let mut local_open_path: Option<std::path::PathBuf> = None;
    if profile.kind == EnvKind::Local {
        let p = std::path::PathBuf::from(&checked);
        if p.exists() {
            local_open_path = Some(p);
        }
    } else if let Some(rest) = checked.strip_prefix("/mnt/mac/Users/") {
        let p = std::path::PathBuf::from(format!("/Users/{}", rest));
        if p.exists() {
            local_open_path = Some(p);
        }
    } else if checked.starts_with("/Users/") {
        let p = std::path::PathBuf::from(&checked);
        if p.exists() {
            local_open_path = Some(p);
        }
    }

    // 2. 纯远程虚拟机文件：安全拉取至本机临时预览缓存后唤起 macOS 原生应用打开
    let final_path = if let Some(p) = local_open_path.filter(|_| artifact.is_none()) {
        p
    } else {
        let bytes = match artifact {
            Some(bytes) => bytes,
            None => state.manager.read_file_bytes(&env_id, &checked).await?,
        };
        let preview_dir = std::env::temp_dir().join("feathercode-preview").join(Uuid::new_v4().to_string());
        tokio::fs::create_dir_all(&preview_dir)
            .await
            .map_err(|e| format!("创建本地预览缓存目录失败：{}", e))?;
        let raw_name = std::path::Path::new(&checked)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("preview-file");
        let safe_name: String = raw_name
            .chars()
            .map(|c| if matches!(c, '/' | '\\' | '\0' | ':') { '_' } else { c })
            .collect();
        let target = preview_dir.join(safe_name);
        tokio::fs::write(&target, &bytes)
            .await
            .map_err(|e| format!("写入本地临时预览文件失败：{}", e))?;
        target
    };

    let status = tokio::process::Command::new("/usr/bin/open")
        .arg(&final_path)
        .status()
        .await
        .map_err(|e| format!("调用 macOS 系统打开失败：{}", e))?;
    if !status.success() {
        return Err("macOS 系统未能打开该文件，请检查本机是否安装了对应格式应用".to_string());
    }
    Ok(final_path.to_string_lossy().into_owned())
}

/// 在 macOS 访达（Finder）中定位并选中本机目录或文件（严格参数数组调用，禁止 Shell 拼接）
#[tauri::command]
pub async fn reveal_in_finder(
    state: State<'_, AppState>,
    env_id: String,
    workspace_root: String,
    target_path: String,
) -> Result<String, String> {
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err("路径不能为空".to_string());
    }
    let resolved = if trimmed.starts_with('/') || trimmed.starts_with("~/") {
        trimmed.to_string()
    } else if !workspace_root.trim().is_empty() {
        format!("{}/{}", workspace_root.trim_end_matches('/'), trimmed)
    } else {
        trimmed.to_string()
    };
    let safe = crate::security::validate_safe_path(&resolved).map_err(|e| e.to_string())?;
    let expanded = if let Some(rest) = safe.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            home.join(rest)
        } else {
            std::path::PathBuf::from(&safe)
        }
    } else if safe == "~" {
        dirs::home_dir().unwrap_or_else(|| std::path::PathBuf::from(&safe))
    } else {
        std::path::PathBuf::from(&safe)
    };

    let local_path = if profile.kind == EnvKind::Local {
        Some(expanded)
    } else if let Some(rest) = safe.strip_prefix("/mnt/mac/Users/") {
        Some(std::path::PathBuf::from(format!("/Users/{}", rest)))
    } else if safe.starts_with("/Users/") {
        Some(std::path::PathBuf::from(&safe))
    } else {
        None
    };

    let Some(path) = local_path.filter(|p| p.exists()) else {
        return Err("该路径位于远程环境或本机不存在，无法在访达中打开".to_string());
    };

    let status = tokio::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&path)
        .status()
        .await
        .map_err(|e| format!("无法唤起访达：{}", e))?;
    if !status.success() {
        return Err("访达未能定位该路径".to_string());
    }
    Ok(path.to_string_lossy().into_owned())
}

pub async fn fuzzy_search_workspace_inner(
    manager: &EnvironmentManager,
    env_id: &str,
    workspace_root: &str,
    query: &str,
) -> Result<Value, String> {
    let safe_root = validate_safe_path(workspace_root).map_err(|e| e.to_string())?;
    if manager.get_agent_kind(env_id).await? != AgentKind::Codex {
        let res = manager
            .exec_command_unified(
                env_id,
                &safe_root,
                vec![
                    "find".to_string(),
                    ".".to_string(),
                    "-maxdepth".to_string(),
                    "4".to_string(),
                    "-not".to_string(),
                    "-path".to_string(),
                    "*/.git/*".to_string(),
                    "-not".to_string(),
                    "-path".to_string(),
                    "*/node_modules/*".to_string(),
                ],
            )
            .await?;
        let q = query.to_ascii_lowercase();
        let files: Vec<Value> = res
            .get("stdout")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .lines()
            .filter_map(|line| {
                let rel = line.trim_start_matches("./");
                if rel.is_empty() || rel == "." {
                    return None;
                }
                if !q.is_empty() && !rel.to_ascii_lowercase().contains(&q) {
                    return None;
                }
                let file_name = rel.rsplit('/').next().unwrap_or(rel);
                Some(json!({
                    "root": safe_root,
                    "path": format!("{}/{}", safe_root.trim_end_matches('/'), rel),
                    "file_name": file_name,
                    "score": 1
                }))
            })
            .take(30)
            .collect();
        return Ok(json!({ "files": files }));
    }
    manager
        .rpc_call(
            env_id,
            "fuzzyFileSearch",
            Some(json!({
                "query": query,
                "roots": [safe_root]
            })),
            10,
        )
        .await
}

#[tauri::command]
pub async fn workspace_fuzzy_search(
    state: State<'_, AppState>,
    env_id: String,
    workspace_root: String,
    query: String,
) -> Result<Value, String> {
    fuzzy_search_workspace_inner(&state.manager, &env_id, &workspace_root, &query).await
}

#[tauri::command]
pub async fn git_inspect_workspace(
    state: State<'_, AppState>,
    env_id: String,
    cwd: String,
) -> Result<GitWorkspaceSnapshot, String> {
    inspect_git_workspace(&state.manager, &env_id, &cwd).await
}

#[tauri::command]
pub async fn git_file_diff(
    state: State<'_, AppState>,
    env_id: String,
    cwd: String,
    rel_path: String,
    ignore_whitespace: bool,
) -> Result<String, String> {
    get_file_git_diff(&state.manager, &env_id, &cwd, &rel_path, ignore_whitespace).await
}

/// 在内置受控沙箱终端中运行单次只读/开发命令（通过官方 command/exec）
#[tauri::command]
pub async fn terminal_exec_command(
    state: State<'_, AppState>,
    env_id: String,
    cwd: String,
    command: Vec<String>,
) -> Result<Value, String> {
    state
        .manager
        .exec_command_unified(&env_id, &cwd, command)
        .await
}

// ==================== 本地项目、会话元数据、偏好、诊断 ====================

#[tauri::command]
pub fn list_projects(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Vec<WorkspaceProject>, String> {
    state.store.list_projects(&env_id)
}

#[tauri::command]
pub fn save_project(
    state: State<'_, AppState>,
    env_id: String,
    path: String,
    name: Option<String>,
    pinned: Option<bool>,
) -> Result<WorkspaceProject, String> {
    let safe_path = validate_safe_path(&path).map_err(|e| e.to_string())?;
    let derived_name = name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            std::path::Path::new(&safe_path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&safe_path)
                .to_string()
        });
    let project = WorkspaceProject {
        id: format!("proj-{}", Uuid::new_v4()),
        env_id,
        path: safe_path,
        name: derived_name,
        pinned: pinned.unwrap_or(false),
        last_opened_at: Utc::now().timestamp(),
    };
    state.store.upsert_project(&project)?;
    Ok(project)
}

#[tauri::command]
pub fn delete_project(
    state: State<'_, AppState>,
    env_id: String,
    path: String,
) -> Result<(), String> {
    state.store.delete_project(&env_id, &path)
}

#[tauri::command]
pub fn list_thread_meta(
    state: State<'_, AppState>,
    env_id: String,
) -> Result<Vec<ThreadLocalMeta>, String> {
    state.store.list_thread_meta(&env_id)
}

#[tauri::command]
pub fn save_thread_meta(
    state: State<'_, AppState>,
    meta: ThreadLocalMeta,
) -> Result<(), String> {
    state.store.upsert_thread_meta(&meta)
}

#[tauri::command]
pub fn get_preference(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<String>, String> {
    state.store.get_preference(&key)
}

#[tauri::command]
pub fn set_preference(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.store.set_preference(&key, &value)
}

#[tauri::command]
pub fn list_diagnostics(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Vec<DiagnosticEntry> {
    state.diagnostics.list(limit.unwrap_or(200))
}

#[tauri::command]
pub fn clear_diagnostics(state: State<'_, AppState>) {
    state.diagnostics.clear();
}

#[tauri::command]
pub fn export_markdown_file(file_path: String, content: String) -> Result<(), String> {
    let safe_path = validate_safe_path(&file_path).map_err(|e| e.to_string())?;
    std::fs::write(&safe_path, content).map_err(|e| format!("写入导出文件失败：{}", e))
}

// ==================== 真实交互式 PTY 终端（iTerm 级体验） ====================

#[tauri::command]
pub async fn pty_spawn(
    state: State<'_, AppState>,
    env_id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;
    state
        .terminals
        .spawn_pty(&profile, cwd.as_deref(), cols, rows)
        .await
}

#[tauri::command]
pub fn pty_write(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.terminals.write(&session_id, &data)
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.terminals.resize(&session_id, cols, rows)
}

#[tauri::command]
pub fn pty_close(state: State<'_, AppState>, session_id: String) {
    state.terminals.close(&session_id);
}

/// 一键在外部 macOS iTerm2（若已安装，否则回退 Terminal.app）中打开当前环境与目录
#[tauri::command]
pub async fn open_external_terminal(
    state: State<'_, AppState>,
    env_id: String,
    cwd: Option<String>,
) -> Result<(), String> {
    let profile = state
        .store
        .get_env_profile(&env_id)?
        .ok_or_else(|| "未找到指定的环境配置".to_string())?;
    let safe_cwd = match cwd.filter(|s| !s.trim().is_empty()) {
        Some(dir) => Some(validate_safe_path(&dir).map_err(|e| e.to_string())?),
        None => profile.default_cwd.clone(),
    };

    let has_iterm = std::path::Path::new("/Applications/iTerm.app").exists();

    match profile.kind {
        EnvKind::Local => {
            let dir = safe_cwd.unwrap_or_else(|| "~".to_string());
            let app_name = if has_iterm { "iTerm" } else { "Terminal" };
            tokio::process::Command::new("/usr/bin/open")
                .args(["-a", app_name, &dir])
                .status()
                .await
                .map_err(|e| format!("无法打开外部终端：{}", e))?;
        }
        EnvKind::Ssh => {
            let host = profile
                .ssh_host
                .as_deref()
                .ok_or_else(|| "SSH 环境缺少主机名".to_string())?;
            let valid_host = validate_ssh_host(host).map_err(|e| e.to_string())?;
            let sq = |s: &str| format!("'{}'", s.replace('\'', "'\"'\"'"));
            let remote_cmd = if let Some(ref dir) = safe_cwd {
                format!(
                    "ssh -tt {} \"cd {} 2>/dev/null; exec \\${{SHELL:-/bin/bash}} -l\"",
                    valid_host,
                    sq(dir)
                )
            } else {
                format!("ssh -tt {}", valid_host)
            };
            let escaped = remote_cmd.replace('\\', "\\\\").replace('"', "\\\"");
            let script = if has_iterm {
                format!(
                    "tell application \"iTerm\"\nactivate\ncreate window with default profile command \"{}\"\nend tell",
                    escaped
                )
            } else {
                format!(
                    "tell application \"Terminal\"\nactivate\ndo script \"{}\"\nend tell",
                    escaped
                )
            };
            tokio::process::Command::new("/usr/bin/osascript")
                .args(["-e", &script])
                .status()
                .await
                .map_err(|e| format!("拉起外部终端失败：{}", e))?;
        }
    }
    Ok(())
}

// ==================== 移动伴侣网关命令 ====================

#[tauri::command]
pub async fn companion_get_status(state: State<'_, AppState>) -> Result<CompanionStatus, String> {
    Ok(state.companion.get_status().await)
}

#[tauri::command]
pub async fn companion_update_config(
    state: State<'_, AppState>,
    patch: CompanionConfigPatch,
) -> Result<CompanionStatus, String> {
    state.companion.update_config(patch).await
}

#[tauri::command]
pub async fn companion_rotate_token(state: State<'_, AppState>) -> Result<CompanionStatus, String> {
    state.companion.rotate_access_token().await
}

#[tauri::command]
pub async fn companion_revoke_sessions(
    state: State<'_, AppState>,
) -> Result<CompanionStatus, String> {
    Ok(state.companion.revoke_all_sessions().await)
}

#[tauri::command]
pub async fn companion_rotate_relay(state: State<'_, AppState>) -> Result<CompanionStatus, String> {
    state.companion.rotate_relay_pairing().await
}
