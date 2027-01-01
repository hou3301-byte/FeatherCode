use crate::codex::EnvironmentManager;
use crate::companion::e2ee::{decode_e2ee_key, decrypt_frame, encrypt_frame};
use crate::diagnostics::DiagnosticsStore;
use crate::protocol::AppEvent;
use axum::body::{to_bytes, Body};
use axum::http::{header, Method, Request};
use axum::Router;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::{broadcast, mpsc, watch, RwLock};
use tokio::time::{interval, sleep, Duration};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use tower::ServiceExt;

#[derive(Debug, Clone)]
pub struct RelayRuntimeStatus {
    pub state: String, // stopped | connecting | connected | error
    pub detail: Option<String>,
}

impl Default for RelayRuntimeStatus {
    fn default() -> Self {
        Self {
            state: "stopped".to_string(),
            detail: None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "t")]
enum ClientToHostFrame {
    #[serde(rename = "req")]
    RpcRequest {
        id: String,
        method: String,
        path: String,
        #[serde(default)]
        body: Option<Value>,
    },
    #[serde(rename = "ping")]
    Ping {
        #[serde(default)]
        id: Option<String>,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HostRpcResponseFrame {
    t: &'static str,
    id: String,
    status: u16,
    content_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    body_base64: Option<String>,
}

pub fn build_relay_ws_url(relay_base_url: &str, room_id: &str) -> Result<String, String> {
    let trimmed = relay_base_url.trim().trim_end_matches('/');
    let ws_base = if let Some(rest) = trimmed.strip_prefix("https://") {
        format!("wss://{}", rest)
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("ws://{}", rest)
    } else if trimmed.starts_with("wss://") || trimmed.starts_with("ws://") {
        trimmed.to_string()
    } else {
        return Err("中继地址必须以 https:// 或 wss:// 开头".to_string());
    };
    Ok(format!("{}/ws/{}?role=host", ws_base, room_id))
}

/// 合并同一批 250ms 窗口中连续的 `item/agentMessage/delta`，显著降低中继消息条数
fn coalesce_events(events: Vec<AppEvent>) -> Vec<AppEvent> {
    let mut out: Vec<AppEvent> = Vec::with_capacity(events.len());
    for ev in events {
        let mut merged = false;
        if let (
            Some(AppEvent::Notification {
                env_id: prev_env,
                method: prev_method,
                params: prev_params,
            }),
            AppEvent::Notification {
                env_id: cur_env,
                method: cur_method,
                params: cur_params,
            },
        ) = (out.last_mut(), &ev)
        {
            if prev_env == cur_env
                && prev_method == "item/agentMessage/delta"
                && cur_method == "item/agentMessage/delta"
                && prev_params.get("threadId") == cur_params.get("threadId")
                && prev_params.get("itemId") == cur_params.get("itemId")
            {
                if let (Some(a), Some(b)) = (
                    prev_params.get("delta").and_then(|v| v.as_str()),
                    cur_params.get("delta").and_then(|v| v.as_str()),
                ) {
                    let combined = format!("{}{}", a, b);
                    if let Some(obj) = prev_params.as_object_mut() {
                        obj.insert("delta".to_string(), json!(combined));
                        merged = true;
                    }
                }
            }
        }
        if !merged {
            out.push(ev);
        }
    }
    out
}

pub struct RelayClientHandle {
    shutdown_tx: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl RelayClientHandle {
    pub fn spawn(
        relay_url: String,
        room_id: String,
        e2ee_key_str: String,
        internal_bearer: String,
        router: Router,
        manager: Arc<EnvironmentManager>,
        status: Arc<RwLock<RelayRuntimeStatus>>,
        diagnostics: Arc<DiagnosticsStore>,
    ) -> Result<Self, String> {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let key = decode_e2ee_key(&e2ee_key_str)?;
        let ws_url = build_relay_ws_url(&relay_url, &room_id)?;
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        let task = tokio::spawn(async move {
            let mut backoff = 2u64;
            loop {
                if *shutdown_rx.borrow() {
                    break;
                }
                {
                    let mut st = status.write().await;
                    st.state = "connecting".to_string();
                    st.detail = Some(format!("正在连接 E2EE 零知识中继 ({})", relay_url));
                }

                match connect_async(&ws_url).await {
                    Ok((ws_stream, _)) => {
                        backoff = 2;
                        {
                            let mut st = status.write().await;
                            st.state = "connected".to_string();
                            st.detail = Some(format!("已连接 {}（AES-256-GCM 端到端加密）", relay_url));
                        }
                        diagnostics.info(
                            "companion",
                            None,
                            format!("已连接 E2EE 零知识中继：{}", relay_url),
                        );

                        let (mut ws_sink, mut ws_source) = ws_stream.split();
                        let (out_tx, mut out_rx) = mpsc::channel::<String>(128);

                        // 1. 事件批合流推送任务（250ms 微批合流，显著节省中继额度）
                        let mut events_rx = manager.subscribe_events();
                        let filter=manager.clone();
                        let ev_out_tx = out_tx.clone();
                        let ev_room = room_id.clone();
                        let ev_task = tokio::spawn(async move {
                            let mut buf: Vec<AppEvent> = Vec::new();
                            let mut flush_tick = interval(Duration::from_millis(250));
                            loop {
                                tokio::select! {
                                    ev = events_rx.recv() => {
                                        match ev {
                                            Ok(app_ev) => {
                                                if !filter.mobile_event(&app_ev,false) {continue;}
                                                if matches!(
                                                    app_ev,
                                                    AppEvent::TerminalOutput { .. }
                                                        | AppEvent::TerminalExited { .. }
                                                ) {
                                                    continue;
                                                }
                                                let urgent = matches!(
                                                    app_ev,
                                                    AppEvent::ServerRequest { .. }
                                                        | AppEvent::ConnectionStateChanged { .. }
                                                );
                                                buf.push(app_ev);
                                                if urgent || buf.len() >= 24 {
                                                    let batch = coalesce_events(std::mem::take(&mut buf));
                                                    if let Ok(plain) = serde_json::to_vec(&json!({ "t": "evBatch", "events": batch })) {
                                                        if let Ok(enc) = encrypt_frame(&key, &ev_room, &plain) {
                                                            if ev_out_tx.send(enc).await.is_err() {
                                                                break;
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                            Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                            Err(broadcast::error::RecvError::Closed) => break,
                                        }
                                    }
                                    _ = flush_tick.tick() => {
                                        if !buf.is_empty() {
                                            let batch = coalesce_events(std::mem::take(&mut buf));
                                            if let Ok(plain) = serde_json::to_vec(&json!({ "t": "evBatch", "events": batch })) {
                                                if let Ok(enc) = encrypt_frame(&key, &ev_room, &plain) {
                                                    if ev_out_tx.send(enc).await.is_err() {
                                                        break;
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        });

                        // 2. 轻量心跳保活（每 45 秒发一次 sys ping，中继直接回 pong 不惊动休眠计费）
                        let ping_tx = out_tx.clone();
                        let ping_task = tokio::spawn(async move {
                            let mut ticker = interval(Duration::from_secs(45));
                            ticker.tick().await;
                            loop {
                                ticker.tick().await;
                                if ping_tx.send(r#"{"sys":"ping"}"#.to_string()).await.is_err() {
                                    break;
                                }
                            }
                        });

                        // 3. 主收发循环
                        let disconnect_reason = loop {
                            tokio::select! {
                                changed = shutdown_rx.changed() => {
                                    if changed.is_err() || *shutdown_rx.borrow() {
                                        let _ = ws_sink.send(WsMsg::Close(None)).await;
                                        break None;
                                    }
                                }
                                Some(out_frame) = out_rx.recv() => {
                                    if let Err(e) = ws_sink.send(WsMsg::Text(out_frame.into())).await {
                                        break Some(format!("发送中继帧失败：{}", e));
                                    }
                                }
                                incoming = ws_source.next() => {
                                    match incoming {
                                        Some(Ok(WsMsg::Text(txt))) => {
                                            let s = txt.as_str();
                                            if s.contains(r#""sys":"#) {
                                                continue;
                                            }
                                            // 异步解密并在内存中执行本机 Axum 路由
                                            let r_router = router.clone();
                                            let r_bearer = internal_bearer.clone();
                                            let r_out = out_tx.clone();
                                            let r_room = room_id.clone();
                                            let frame_owned = s.to_string();
                                            tokio::spawn(async move {
                                                handle_encrypted_client_frame(
                                                    &key,
                                                    &r_room,
                                                    &frame_owned,
                                                    r_router,
                                                    &r_bearer,
                                                    r_out,
                                                )
                                                .await;
                                            });
                                        }
                                        Some(Ok(WsMsg::Ping(data))) => {
                                            let _ = ws_sink.send(WsMsg::Pong(data)).await;
                                        }
                                        Some(Ok(WsMsg::Close(_))) | None => {
                                            break Some(format!("中继连接已断开，{} 秒后自动重连", backoff));
                                        }
                                        Some(Err(e)) => {
                                            break Some(format!("中继读取异常：{}（{} 秒后重连）", e, backoff));
                                        }
                                        _ => {}
                                    }
                                }
                            }
                        };

                        ev_task.abort();
                        ping_task.abort();

                        if *shutdown_rx.borrow() {
                            break;
                        }
                        if let Some(reason) = disconnect_reason {
                            diagnostics.warn("companion", None, &reason);
                            let mut st = status.write().await;
                            st.state = "error".to_string();
                            st.detail = Some(reason);
                        }
                    }
                    Err(e) => {
                        let msg = format!("连接 E2EE 中继失败：{}（{} 秒后重试）", e, backoff);
                        diagnostics.warn("companion", None, &msg);
                        let mut st = status.write().await;
                        st.state = "error".to_string();
                        st.detail = Some(msg);
                    }
                }

                tokio::select! {
                    _ = sleep(Duration::from_secs(backoff)) => {}
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                }
                backoff = (backoff * 2).min(20);
            }

            let mut st = status.write().await;
            st.state = "stopped".to_string();
            st.detail = None;
        });

        Ok(Self { shutdown_tx, task })
    }

    pub async fn stop(self) {
        let _ = self.shutdown_tx.send(true);
        let _ = self.task.await;
    }
}

pub(super) async fn handle_encrypted_client_frame(
    key: &[u8; 32],
    room_id: &str,
    frame_json: &str,
    router: Router,
    internal_bearer: &str,
    out_tx: mpsc::Sender<String>,
) {
    let Ok(plain) = decrypt_frame(key, room_id, frame_json) else {
        // 无法解密的帧（错误密钥或被篡改）静默丢弃
        return;
    };
    let Ok(req_frame) = serde_json::from_slice::<ClientToHostFrame>(&plain) else {
        return;
    };

    match req_frame {
        ClientToHostFrame::Ping { id } => {
            if let Ok(bytes) = serde_json::to_vec(&json!({ "t": "pong", "id": id })) {
                if let Ok(enc) = encrypt_frame(key, room_id, &bytes) {
                    let _ = out_tx.send(enc).await;
                }
            }
        }
        ClientToHostFrame::RpcRequest {
            id,
            method,
            path,
            body,
        } => {
            // 安全白名单：仅允许调用 /api/ 内部伴侣端点
            if !path.starts_with("/api/") {
                let err_frame = HostRpcResponseFrame {
                    t: "res",
                    id,
                    status: 403,
                    content_type: "application/json".to_string(),
                    body: Some(json!({ "error": "仅允许调用 /api/ 端点" })),
                    body_base64: None,
                };
                if let Ok(bytes) = serde_json::to_vec(&err_frame) {
                    if let Ok(enc) = encrypt_frame(key, room_id, &bytes) {
                        let _ = out_tx.send(enc).await;
                    }
                }
                return;
            }

            let http_method = Method::from_bytes(method.as_bytes()).unwrap_or(Method::GET);
            let req_body = match body {
                Some(v) => Body::from(serde_json::to_vec(&v).unwrap_or_default()),
                None => Body::empty(),
            };

            let req = Request::builder()
                .extension(super::push::EncryptedRelay)
                .method(http_method)
                .uri(&path)
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {}", internal_bearer))
                .body(req_body);

            let resp_frame = match req {
                Ok(http_req) => match router.oneshot(http_req).await {
                    Ok(http_resp) => {
                        let status = http_resp.status().as_u16();
                        let ct = http_resp
                            .headers()
                            .get(header::CONTENT_TYPE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("application/octet-stream")
                            .to_string();
                        let raw_bytes = to_bytes(http_resp.into_body(), 15 * 1024 * 1024)
                            .await
                            .unwrap_or_default();
                        if ct.contains("application/json") {
                            let parsed = serde_json::from_slice::<Value>(&raw_bytes)
                                .unwrap_or_else(|_| json!({}));
                            HostRpcResponseFrame {
                                t: "res",
                                id,
                                status,
                                content_type: ct,
                                body: Some(parsed),
                                body_base64: None,
                            }
                        } else {
                            HostRpcResponseFrame {
                                t: "res",
                                id,
                                status,
                                content_type: ct,
                                body: None,
                                body_base64: Some(B64.encode(&raw_bytes)),
                            }
                        }
                    }
                    Err(e) => HostRpcResponseFrame {
                        t: "res",
                        id,
                        status: 500,
                        content_type: "application/json".to_string(),
                        body: Some(json!({ "error": format!("内部路由调用失败：{}", e) })),
                        body_base64: None,
                    },
                },
                Err(e) => HostRpcResponseFrame {
                    t: "res",
                    id,
                    status: 400,
                    content_type: "application/json".to_string(),
                    body: Some(json!({ "error": format!("非法请求路径：{}", e) })),
                    body_base64: None,
                },
            };

            if let Ok(bytes) = serde_json::to_vec(&resp_frame) {
                let frames = encode_response_frames(key, room_id, &resp_frame.id, &bytes);
                for enc in frames {
                    if out_tx.send(enc).await.is_err() {
                        break;
                    }
                }
            }
        }
    }
}

/// Cloudflare Workers WebSocket 单帧硬限为 1 MiB；
/// 超过 420 KiB 的明文（加密 + Base64 约 560 KiB）自动按 400 KiB 分片发送，
/// 每片独立 AES-256-GCM 加密，彻底避免大历史会话或大文件预览被边缘断连。
const MAX_SINGLE_PLAIN_BYTES: usize = 420 * 1024;
const CHUNK_RAW_BYTES: usize = 400 * 1024;

fn encode_response_frames(
    key: &[u8; 32],
    room_id: &str,
    req_id: &str,
    plain_bytes: &[u8],
) -> Vec<String> {
    if plain_bytes.len() <= MAX_SINGLE_PLAIN_BYTES {
        return encrypt_frame(key, room_id, plain_bytes)
            .map(|f| vec![f])
            .unwrap_or_default();
    }
    let chunks: Vec<&[u8]> = plain_bytes.chunks(CHUNK_RAW_BYTES).collect();
    let total = chunks.len();
    let mut out = Vec::with_capacity(total);
    for (seq, slice) in chunks.into_iter().enumerate() {
        let envelope = json!({
            "t": "chunk",
            "id": req_id,
            "seq": seq,
            "total": total,
            "data": B64.encode(slice),
        });
        if let Ok(bytes) = serde_json::to_vec(&envelope) {
            if let Ok(enc) = encrypt_frame(key, room_id, &bytes) {
                out.push(enc);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[allow(deprecated)]
    fn rustls_ring_crypto_provider_installs_without_panic() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let provider = rustls::crypto::CryptoProvider::get_default();
        assert!(provider.is_some(), "应成功安装默认 rustls ring CryptoProvider");
        // 验证 ClientConfig::builder() 可正常使用默认 provider 而不 panic
        let _builder = rustls::ClientConfig::builder();
    }

    #[test]
    fn build_relay_ws_url_converts_https_to_wss() {
        let url = build_relay_ws_url("https://relay.example.com/", "room123").unwrap();
        assert_eq!(url, "wss://relay.example.com/ws/room123?role=host");
    }

    #[test]
    fn large_response_payload_splits_into_sub_1mb_encrypted_chunks() {
        let key = [7u8; 32];
        let room_id = "room_chunk_test_12345678901234567890";
        let big = vec![b'x'; 950 * 1024];
        let frames = encode_response_frames(&key, room_id, "req-big", &big);
        assert_eq!(frames.len(), 3);
        let mut rebuilt = Vec::new();
        for (idx, frame) in frames.iter().enumerate() {
            assert!(
                frame.len() < 750 * 1024,
                "每片加密帧必须远小于 Cloudflare 1 MiB 限制"
            );
            let plain = decrypt_frame(&key, room_id, frame).unwrap();
            let val: Value = serde_json::from_slice(&plain).unwrap();
            assert_eq!(val["t"], "chunk");
            assert_eq!(val["id"], "req-big");
            assert_eq!(val["seq"], idx);
            assert_eq!(val["total"], 3);
            let part = B64.decode(val["data"].as_str().unwrap()).unwrap();
            rebuilt.extend_from_slice(&part);
        }
        assert_eq!(rebuilt, big);
    }
}
