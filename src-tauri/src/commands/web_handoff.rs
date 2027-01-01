//! Ephemeral loopback exchange for one explicitly opened workflow step.
//! The extension gets a single-use ticket, never a general FeatherCode API.
use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{Html, IntoResponse},
    routing::{get, post},
    Router,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, Window};
use tokio::{
    net::TcpListener,
    sync::{mpsc, oneshot},
};
use uuid::Uuid;

const ORIGIN: &str = "chrome-extension://johmbdfocmokckjkpihkmekfmlhdlmlj";
const LIMIT: usize = 2 * 1024 * 1024;
const LANDING: &str = r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>FeatherCode · 网页交接</title>
<style>body{font:16px/1.7 system-ui;max-width:32rem;margin:16vh auto;padding:2rem;color-scheme:light dark}small{opacity:.65}</style>
<small>FeatherCode</small><h2>正在连接网页交接扩展…</h2>
<p>如果页面没有跳转，请检查当前浏览器已启用 FeatherCode 扩展。首次使用请在扩展管理中打开开发者模式，加载解压后的 chatgpt-0.2.0 文件夹，再回到任务中心重试。</p>
<p>可以关闭此页，改用手动交接。</p></html>"#;

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<Uuid, oneshot::Sender<()>>>);

#[derive(PartialEq, Debug)]
enum Phase {
    Waiting,
    Claimed,
    Sent,
    Filled,
    Closed,
}
#[derive(Debug)]
enum Update {
    Claimed,
    Filled,
    Done(Delivery),
    Failed,
}

#[derive(Debug, serde::Serialize)]
pub struct Delivery {
    text: String,
    direct: bool,
}
struct Exchange {
    host: String,
    auth: String,
    prompt: String,
    phase: Phase,
    events: mpsc::UnboundedSender<Update>,
}
type Shared = Arc<Mutex<Exchange>>;
impl Exchange {
    fn accept(
        &mut self,
        headers: &HeaderMap,
        op: &str,
        text: String,
    ) -> Result<String, StatusCode> {
        if headers
            .get(header::HOST)
            .is_none_or(|h| h != self.host.as_str())
            || headers.get(header::ORIGIN).is_none_or(|h| h != ORIGIN)
            || headers
                .get(header::AUTHORIZATION)
                .is_none_or(|h| h != self.auth.as_str())
        {
            return Err(StatusCode::FORBIDDEN);
        }
        let (next, update) = match (&self.phase, op) {
            (Phase::Waiting, "claim") => (Phase::Claimed, Update::Claimed),
            (Phase::Claimed, "prompt") => {
                self.phase = Phase::Sent;
                return Ok(std::mem::take(&mut self.prompt));
            }
            (Phase::Sent, "filled") => (Phase::Filled, Update::Filled),
            (Phase::Filled, "return" | "deliver") => {
                if text.trim().is_empty() || text.len() > LIMIT || text.contains('\0') {
                    return Err(StatusCode::BAD_REQUEST);
                }
                (
                    Phase::Closed,
                    Update::Done(Delivery {
                        text,
                        direct: op == "deliver",
                    }),
                )
            }
            (Phase::Claimed | Phase::Sent | Phase::Filled, "failed") => {
                (Phase::Closed, Update::Failed)
            }
            _ => return Err(StatusCode::CONFLICT),
        };
        self.phase = next;
        self.events.send(update).map_err(|_| StatusCode::GONE)?;
        Ok(String::new())
    }
}

async fn handle(
    State(x): State<Shared>,
    Path(op): Path<String>,
    headers: HeaderMap,
    text: String,
) -> impl IntoResponse {
    let result = x.lock().unwrap().accept(&headers, &op, text);
    ([(header::CACHE_CONTROL, "no-store")], result)
}

async fn exchange(
    prompt: String,
    mut cancel: oneshot::Receiver<()>,
    launch: impl FnOnce(String) -> Result<(), String>,
    progress: impl Fn(&str),
) -> Result<Delivery, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "无法启动本机交接")?;
    let host = listener
        .local_addr()
        .map_err(|_| "无法获取本机端口")?
        .to_string();
    let token = Uuid::new_v4().simple().to_string();
    let url = format!("http://{host}/feathercode-handoff/#{token}");
    let (events, mut updates) = mpsc::unbounded_channel();
    let state = Arc::new(Mutex::new(Exchange {
        host,
        auth: format!("Bearer {token}"),
        prompt,
        phase: Phase::Waiting,
        events,
    }));
    let app = Router::new()
        .route(
            "/feathercode-handoff/",
            get(|| async {
                (
                    [
                        (header::CACHE_CONTROL, "no-store"),
                        (header::REFERRER_POLICY, "no-referrer"),
                        (
                            header::CONTENT_SECURITY_POLICY,
                            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
                        ),
                    ],
                    Html(LANDING),
                )
            }),
        )
        .route("/{op}", post(handle))
        .layer(DefaultBodyLimit::max(LIMIT))
        .with_state(state.clone());
    let (stop, shutdown) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = shutdown.await;
            })
            .await;
    });
    launch(url)?;
    let mut timeout = Duration::from_secs(35);
    let mut message = "扩展未连接，请先加载扩展并检查所选浏览器";
    let result = loop {
        let update = tokio::select! {
            _ = &mut cancel => break Err("已取消交接".into()),
            _ = tokio::time::sleep(timeout) => break Err(message.into()),
            update = updates.recv() => update,
        };
        match update {
            Some(Update::Claimed) => {
                progress("claimed");
                timeout = Duration::from_secs(90);
                message = "未能预填，请登录 ChatGPT 并检查输入框后重试";
            }
            Some(Update::Filled) => {
                progress("filled");
                timeout = Duration::from_secs(3600);
                message = "交接已超时，可以手动粘贴回复";
            }
            Some(Update::Done(delivery)) => break Ok(delivery),
            _ => break Err("标签页已关闭或预填未完成，请检查登录状态和已有草稿".into()),
        }
    };
    state.lock().unwrap().phase = Phase::Closed;
    let _ = stop.send(());
    result
}

#[tauri::command]
pub async fn web_handoff(
    window: Window,
    sessions: tauri::State<'_, Sessions>,
    id: Uuid,
    browser: String,
    prompt: String,
    progress: Channel<String>,
) -> Result<Delivery, String> {
    if window.label() != "main" || prompt.trim().is_empty() || prompt.len() > LIMIT {
        return Err("请在主窗口使用 2 MB 以内的指令".into());
    }
    let app = match browser.as_str() {
        "chrome" => "Google Chrome",
        "edge" => "Microsoft Edge",
        _ => return Err("不支持的浏览器".into()),
    };
    let (cancel, receiver) = oneshot::channel();
    {
        let mut pending = sessions.0.lock().unwrap();
        if pending.len() >= 16 || pending.contains_key(&id) {
            return Err("请先完成或取消已有交接".into());
        }
        pending.insert(id, cancel);
    }
    let result = exchange(
        prompt,
        receiver,
        |url| {
            let status = std::process::Command::new("/usr/bin/open")
                .args(["-a", app])
                .arg(url)
                .stderr(std::process::Stdio::null())
                .status()
                .map_err(|_| "无法打开浏览器")?;
            if !status.success() {
                return Err(format!("请检查是否已安装 {app}"));
            }
            Ok(())
        },
        |s| {
            let _ = progress.send(s.to_owned());
        },
    )
    .await;
    sessions.0.lock().unwrap().remove(&id);
    if result.as_ref().is_ok_and(|delivery| !delivery.direct) {
        // The user explicitly chose to deliver the selection.
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    result
}

#[tauri::command]
pub fn cancel_web_handoff(window: Window, sessions: tauri::State<'_, Sessions>, id: Uuid) {
    if window.label() == "main" {
        if let Some(stop) = sessions.0.lock().unwrap().remove(&id) {
            let _ = stop.send(());
        }
    }
}

// A stable directory for Chrome's "Load unpacked". Do not depend on a
// development checkout or write to browser profiles.
#[tauri::command]
pub fn reveal_web_extension(window: Window, browser: String) -> Result<(), String> {
    use std::fs;
    use std::io::Write;
    use tauri::Manager;
    use tauri_plugin_opener::OpenerExt;
    if window.label() != "main" {
        return Err("请在主窗口安装扩展".into());
    }
    let (name, url) = match browser.as_str() {
        "chrome" => ("Google Chrome", "chrome://extensions/"),
        "edge" => ("Microsoft Edge", "edge://extensions/"),
        _ => return Err("不支持的浏览器".into()),
    };
    let folder = window
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("extensions")
        .join("chatgpt-0.2.0");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    if folder.is_symlink() {
        return Err("扩展目录不能是链接".into());
    }
    for (name, data) in [
        (
            "worker.js",
            include_str!("../../../extensions/chatgpt/worker.js"),
        ),
        (
            "reply.js",
            include_str!("../../../extensions/chatgpt/reply.js"),
        ),
        (
            "connect.js",
            include_str!("../../../extensions/chatgpt/connect.js"),
        ),
        (
            "manifest.json",
            include_str!("../../../extensions/chatgpt/manifest.json"),
        ),
    ] {
        let file = folder.join(name);
        if file.is_symlink() {
            return Err("扩展文件不能是链接".into());
        }
        if fs::read_to_string(&file).as_deref().ok() != Some(data) {
            fs::File::create_new(file)
                .and_then(|mut f| f.write_all(data.as_bytes()))
                .map_err(|_| "无法创建扩展，已有同名文件时请先检查扩展目录")?;
        }
    }
    let opened = std::process::Command::new("/usr/bin/open")
        .args(["-a", name, url])
        .status()
        .is_ok_and(|status| status.success());
    window
        .opener()
        .reveal_item_in_dir(folder)
        .map_err(|e| e.to_string())?;
    if !opened {
        return Err(format!("请在 {name} 打开 {url} 并加载已定位的文件夹"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_exact_origin_ticket_host_and_sequence() {
        let (events, mut rx) = mpsc::unbounded_channel();
        let mut x = Exchange {
            host: "127.0.0.1:1234".into(),
            auth: "Bearer test".into(),
            prompt: "任务".into(),
            phase: Phase::Waiting,
            events,
        };
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, ORIGIN.parse().unwrap());
        headers.insert(header::HOST, x.host.parse().unwrap());
        headers.insert(header::AUTHORIZATION, x.auth.parse().unwrap());
        for h in [header::HOST, header::ORIGIN, header::AUTHORIZATION] {
            let mut invalid = headers.clone();
            invalid.insert(h, "invalid".parse().unwrap());
            assert_eq!(
                x.accept(&invalid, "claim", "".into()),
                Err(StatusCode::FORBIDDEN)
            );
        }
        assert!(x.accept(&headers, "prompt", "".into()).is_err());
        x.accept(&headers, "claim", "".into()).unwrap();
        assert!(matches!(rx.try_recv(), Ok(Update::Claimed)));
        assert_eq!(x.accept(&headers, "prompt", "".into()).unwrap(), "任务");
        assert!(x.accept(&headers, "prompt", "".into()).is_err());
        assert!(x.accept(&headers, "return", "提前".into()).is_err());
        x.accept(&headers, "filled", "".into()).unwrap();
        assert!(matches!(rx.try_recv(), Ok(Update::Filled)));
        for bad in [" ".to_owned(), "x".repeat(LIMIT + 1)] {
            assert!(x.accept(&headers, "return", bad).is_err());
        }
        x.accept(&headers, "return", "交付".into()).unwrap();
        assert!(matches!(rx.try_recv(),Ok(Update::Done(s)) if s.text=="交付" && !s.direct));
        assert!(x.accept(&headers, "return", "重复".into()).is_err());
    }

    #[test]
    fn direct_delivery_is_single_use_and_requires_a_filled_tab() {
        let (events, mut rx) = mpsc::unbounded_channel();
        let mut x = Exchange {
            host: "127.0.0.1:1234".into(),
            auth: "Bearer test".into(),
            prompt: "任务".into(),
            phase: Phase::Sent,
            events,
        };
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, ORIGIN.parse().unwrap());
        headers.insert(header::HOST, x.host.parse().unwrap());
        headers.insert(header::AUTHORIZATION, x.auth.parse().unwrap());
        assert!(x.accept(&headers, "deliver", "正文".into()).is_err());
        x.accept(&headers, "filled", "".into()).unwrap();
        assert!(matches!(rx.try_recv(), Ok(Update::Filled)));
        x.accept(&headers, "deliver", "正文".into()).unwrap();
        assert!(matches!(rx.try_recv(),Ok(Update::Done(s)) if s.text=="正文" && s.direct));
        assert!(x.accept(&headers, "deliver", "重复".into()).is_err());
    }

    #[tokio::test]
    async fn cancel_closes_temporary_session() {
        let (tx, rx) = oneshot::channel();
        let result = exchange(
            "原文".into(),
            rx,
            |url| {
                assert!(url.starts_with("http://127.0.0.1:") && !url.contains("原文"));
                tx.send(()).unwrap();
                Ok(())
            },
            |_| panic!("unexpected progress"),
        )
        .await;
        assert_eq!(result.unwrap_err(), "已取消交接");
    }
}
