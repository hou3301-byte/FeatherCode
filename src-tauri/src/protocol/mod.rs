use crate::diagnostics::DiagnosticsStore;
use crate::transport::{StdioTransport, TransportExitEvent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcErrorPayload {
    pub code: i64,
    pub message: String,
    pub data: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingServerRequest {
    pub id: Value,
    pub method: String,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingNotification {
    pub method: String,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCapabilities {
    pub codex_version: Option<String>,
    pub user_agent: Option<String>,
    pub codex_home: Option<String>,
    pub platform_family: Option<String>,
    pub platform_os: Option<String>,
    pub supports_rate_limits: bool,
    pub supports_models: bool,
    pub supports_threads: bool,
    #[serde(default)]
    pub supports_thread_fork: bool,
    pub supports_mcp: bool,
    pub supports_skills: bool,
    pub supports_fs: bool,
    pub supports_command_exec: bool,
    pub supports_fuzzy_search: bool,
    pub supports_daemon_proxy: bool,
}

impl Default for ServerCapabilities {
    fn default() -> Self {
        Self {
            codex_version: None,
            user_agent: None,
            codex_home: None,
            platform_family: None,
            platform_os: None,
            supports_rate_limits: true,
            supports_models: true,
            supports_threads: true,
            supports_thread_fork: true,
            supports_mcp: true,
            supports_skills: true,
            supports_fs: true,
            supports_command_exec: true,
            supports_fuzzy_search: true,
            supports_daemon_proxy: false,
        }
    }
}

/// 推送至 React 前端的标准化事件流（屏蔽原始 JSON-RPC 传输帧细节）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AppEvent {
    #[serde(rename_all = "camelCase")]
    ConnectionStateChanged {
        env_id: String,
        state: String,
        detail: Option<String>,
        exit_event: Option<TransportExitEvent>,
    },
    #[serde(rename_all = "camelCase")]
    Notification {
        env_id: String,
        method: String,
        params: Value,
    },
    #[serde(rename_all = "camelCase")]
    ServerRequest {
        env_id: String,
        request_id: Value,
        method: String,
        params: Value,
    },
    #[serde(rename_all = "camelCase")]
    UnknownProtocolEvent {
        env_id: String,
        method: String,
    },
    #[serde(rename_all = "camelCase")]
    TerminalOutput {
        env_id: String,
        session_id: String,
        data: String,
    },
    #[serde(rename_all = "camelCase")]
    TerminalExited {
        env_id: String,
        session_id: String,
    },
}

/// 已知的 Codex 0.180.0 官方 ServerNotification 列表（用于区分已知/未知事件诊断）
pub fn is_known_notification(method: &str) -> bool {
    matches!(
        method,
        "error"
            | "warning"
            | "guardianWarning"
            | "deprecationNotice"
            | "configWarning"
            | "thread/started"
            | "thread/status/changed"
            | "thread/readState/changed"
            | "thread/archived"
            | "thread/deleted"
            | "thread/unarchived"
            | "thread/closed"
            | "thread/reverted"
            | "thread/name/updated"
            | "thread/section/changed"
            | "thread/attachment/updated"
            | "thread/goal/updated"
            | "thread/goal/cleared"
            | "thread/queue/changed"
            | "thread/project/updated"
            | "thread/settings/updated"
            | "thread/tokenUsage/updated"
            | "thread/compacted"
            | "turn/started"
            | "turn/completed"
            | "turn/diff/updated"
            | "turn/plan/updated"
            | "item/started"
            | "item/completed"
            | "item/agentMessage/delta"
            | "item/plan/delta"
            | "item/reasoning/summaryTextDelta"
            | "item/reasoning/summaryPartAdded"
            | "item/reasoning/textDelta"
            | "item/commandExecution/outputDelta"
            | "item/commandExecution/terminalInteraction"
            | "item/fileChange/outputDelta"
            | "item/fileChange/patchUpdated"
            | "item/mcpToolCall/progress"
            | "item/autoApprovalReview/started"
            | "item/autoApprovalReview/completed"
            | "command/exec/outputDelta"
            | "process/outputDelta"
            | "process/exited"
            | "serverRequest/resolved"
            | "account/updated"
            | "account/rateLimits/updated"
            | "account/login/completed"
            | "skills/changed"
            | "mcpServer/startupStatus/updated"
            | "mcpServer/oauthLogin/completed"
            | "fs/changed"
            | "fuzzyFileSearch/sessionUpdated"
            | "fuzzyFileSearch/sessionCompleted"
            | "remoteControl/status/changed"
            | "hook/started"
            | "hook/completed"
            | "model/rerouted"
            | "model/verification"
            | "rawResponseItem/completed"
            | "rawResponse/completed"
    )
}

pub struct JsonRpcSession {
    transport: Arc<StdioTransport>,
    next_id: AtomicI64,
    pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, RpcErrorPayload>>>>>,
    env_id: String,
    diagnostics: Arc<DiagnosticsStore>,
}

impl JsonRpcSession {
    pub fn new(
        env_id: String,
        transport: StdioTransport,
        mut line_rx: mpsc::UnboundedReceiver<String>,
        diagnostics: Arc<DiagnosticsStore>,
        notification_tx: mpsc::UnboundedSender<IncomingNotification>,
        server_request_tx: mpsc::UnboundedSender<IncomingServerRequest>,
    ) -> Arc<Self> {
        let pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, RpcErrorPayload>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let transport_arc = Arc::new(transport);
        let session = Arc::new(Self {
            transport: transport_arc,
            next_id: AtomicI64::new(1),
            pending: pending.clone(),
            env_id: env_id.clone(),
            diagnostics: diagnostics.clone(),
        });

        let pending_loop = pending.clone();
        let env_loop = env_id.clone();
        let diag_loop = diagnostics.clone();
        tokio::spawn(async move {
            while let Some(line) = line_rx.recv().await {
                match serde_json::from_str::<Value>(&line) {
                    Ok(val) => {
                        let has_method = val.get("method").and_then(|m| m.as_str()).is_some();
                        let has_id = val.get("id").is_some();

                        if has_method && has_id {
                            // 服务端主动发起的请求（审批 / 用户输入等）
                            let method = val["method"].as_str().unwrap_or_default().to_string();
                            let id = val["id"].clone();
                            let params = val.get("params").cloned().unwrap_or(Value::Null);
                            let _ = server_request_tx.send(IncomingServerRequest {
                                id,
                                method,
                                params,
                            });
                        } else if has_method {
                            // 服务端推送通知
                            let method = val["method"].as_str().unwrap_or_default().to_string();
                            let params = val.get("params").cloned().unwrap_or(Value::Null);
                            let _ = notification_tx.send(IncomingNotification { method, params });
                        } else if has_id {
                            // 客户端请求的响应
                            if let Some(id_num) = val.get("id").and_then(|v| v.as_i64()) {
                                let tx = pending_loop.lock().await.remove(&id_num);
                                if let Some(tx) = tx {
                                    if let Some(err) = val.get("error") {
                                        let payload = RpcErrorPayload {
                                            code: err.get("code").and_then(|c| c.as_i64()).unwrap_or(-32000),
                                            message: err
                                                .get("message")
                                                .and_then(|m| m.as_str())
                                                .unwrap_or("未知协议错误")
                                                .to_string(),
                                            data: err.get("data").cloned(),
                                        };
                                        let _ = tx.send(Err(payload));
                                    } else {
                                        let result = val.get("result").cloned().unwrap_or(Value::Null);
                                        let _ = tx.send(Ok(result));
                                    }
                                }
                            }
                        }
                    }
                    Err(e) => {
                        diag_loop.warn(
                            "protocol",
                            Some(&env_loop),
                            format!("忽略无法解析的非 JSON 行：{}", e),
                        );
                    }
                }
            }

            // 传输关闭：唤醒所有尚未完成的 pending 请求
            let mut guard = pending_loop.lock().await;
            for (_, tx) in guard.drain() {
                let _ = tx.send(Err(RpcErrorPayload {
                    code: -32099,
                    message: "与 Codex App Server 的连接已断开".to_string(),
                    data: None,
                }));
            }
        });

        session
    }

    pub async fn request(
        &self,
        method: &str,
        params: Option<Value>,
        timeout_secs: u64,
    ) -> Result<Value, RpcErrorPayload> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let frame = match params {
            Some(p) => json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": p }),
            None => json!({ "jsonrpc": "2.0", "id": id, "method": method }),
        };

        let raw = serde_json::to_string(&frame).map_err(|e| RpcErrorPayload {
            code: -32700,
            message: format!("序列化请求失败：{}", e),
            data: None,
        })?;

        if let Err(e) = self.transport.send_line(raw).await {
            self.pending.lock().await.remove(&id);
            return Err(RpcErrorPayload {
                code: -32098,
                message: e,
                data: None,
            });
        }

        match tokio::time::timeout(Duration::from_secs(timeout_secs), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err(RpcErrorPayload {
                code: -32099,
                message: "连接中断，等待响应失败".to_string(),
                data: None,
            }),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                self.diagnostics.warn(
                    "protocol",
                    Some(&self.env_id),
                    format!("RPC 方法 {} 超时（{}s）", method, timeout_secs),
                );
                Err(RpcErrorPayload {
                    code: -32097,
                    message: format!("请求 {} 超时（{}秒）", method, timeout_secs),
                    data: None,
                })
            }
        }
    }

    pub async fn notify(&self, method: &str, params: Option<Value>) -> Result<(), String> {
        let frame = match params {
            Some(p) => json!({ "jsonrpc": "2.0", "method": method, "params": p }),
            None => json!({ "jsonrpc": "2.0", "method": method }),
        };
        let raw = serde_json::to_string(&frame).map_err(|e| e.to_string())?;
        self.transport.send_line(raw).await
    }

    /// 回写服务端主动发起的请求（审批决定 / 用户输入回答等）
    pub async fn respond_to_server_request(
        &self,
        request_id: Value,
        result: Value,
    ) -> Result<(), String> {
        let frame = json!({
            "jsonrpc": "2.0",
            "id": request_id,
            "result": result,
        });
        let raw = serde_json::to_string(&frame).map_err(|e| e.to_string())?;
        self.transport.send_line(raw).await
    }

    pub async fn shutdown(&self) {
        self.transport.shutdown().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_known_notification_detection() {
        assert!(is_known_notification("item/agentMessage/delta"));
        assert!(is_known_notification("turn/diff/updated"));
        assert!(is_known_notification("account/rateLimits/updated"));
        assert!(!is_known_notification("future/experimental/unknownEvent"));
    }
}
