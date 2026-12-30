use crate::diagnostics::DiagnosticsStore;
use crate::security::validate_ssh_host;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{watch, RwLock};
use tokio::time::{sleep, Duration};

#[derive(Debug, Clone)]
pub struct TunnelRuntimeStatus {
    pub state: String, // stopped | connecting | connected | error
    pub detail: Option<String>,
}

impl Default for TunnelRuntimeStatus {
    fn default() -> Self {
        Self {
            state: "stopped".to_string(),
            detail: None,
        }
    }
}

/// 构造安全的 OpenSSH 反向转发参数数组：
/// - 绝不拼接 Shell 字符串；
/// - 绝不关闭 StrictHostKeyChecking；
/// - 强制仅绑定远端回环 127.0.0.1:<remote_port> 避免在远端直接裸露 0.0.0.0。
pub fn build_reverse_tunnel_args(
    ssh_host: &str,
    local_port: u16,
    remote_port: u16,
) -> Result<Vec<String>, String> {
    let safe_host = validate_ssh_host(ssh_host).map_err(|e| e.to_string())?;
    if local_port < 1024 || remote_port < 1024 {
        return Err("反向隧道端口必须在 1024~65535 之间".to_string());
    }
    Ok(vec![
        "-N".to_string(),
        "-T".to_string(),
        "-o".to_string(),
        "BatchMode=yes".to_string(),
        "-o".to_string(),
        "ExitOnForwardFailure=yes".to_string(),
        "-o".to_string(),
        "ServerAliveInterval=15".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
        "-R".to_string(),
        format!("127.0.0.1:{}:127.0.0.1:{}", remote_port, local_port),
        "--".to_string(),
        safe_host,
    ])
}

pub struct ReverseTunnelHandle {
    shutdown_tx: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl ReverseTunnelHandle {
    pub fn spawn(
        ssh_host: String,
        local_port: u16,
        remote_port: u16,
        status: Arc<RwLock<TunnelRuntimeStatus>>,
        diagnostics: Arc<DiagnosticsStore>,
    ) -> Result<Self, String> {
        let args = build_reverse_tunnel_args(&ssh_host, local_port, remote_port)?;
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        let task = tokio::spawn(async move {
            let mut backoff_secs = 2u64;
            loop {
                if *shutdown_rx.borrow() {
                    break;
                }
                {
                    let mut st = status.write().await;
                    st.state = "connecting".to_string();
                    st.detail = Some(format!(
                        "正在建立 SSH 反向隧道 ({} 127.0.0.1:{} → 本机 127.0.0.1:{})",
                        ssh_host, remote_port, local_port
                    ));
                }

                let mut cmd = Command::new("/usr/bin/ssh");
                cmd.args(&args)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::piped())
                    .kill_on_drop(true);

                match cmd.spawn() {
                    Ok(mut child) => {
                        let stderr_buf = Arc::new(RwLock::new(String::new()));
                        if let Some(stderr) = child.stderr.take() {
                            let buf_clone = stderr_buf.clone();
                            tokio::spawn(async move {
                                let mut reader = BufReader::new(stderr).lines();
                                while let Ok(Some(line)) = reader.next_line().await {
                                    let mut guard = buf_clone.write().await;
                                    if guard.len() < 1024 {
                                        if !guard.is_empty() {
                                            guard.push('\n');
                                        }
                                        guard.push_str(&line);
                                    }
                                }
                            });
                        }

                        // 如果进程存活超过 1.5s 且未立即退出，则视为反向端口转发已成功建立
                        let connected_timer = sleep(Duration::from_millis(1500));
                        tokio::pin!(connected_timer);
                        let mut marked_connected = false;

                        let exit_reason: Option<String> = loop {
                            tokio::select! {
                                _ = &mut connected_timer, if !marked_connected => {
                                    marked_connected = true;
                                    backoff_secs = 2;
                                    let mut st = status.write().await;
                                    st.state = "connected".to_string();
                                    st.detail = Some(format!(
                                        "已连接 {}（远端 127.0.0.1:{} → 本机 127.0.0.1:{}）",
                                        ssh_host, remote_port, local_port
                                    ));
                                    diagnostics.info(
                                        "companion",
                                        None,
                                        format!("SSH 反向隧道已建立：{} :{}", ssh_host, remote_port),
                                    );
                                }
                                changed = shutdown_rx.changed() => {
                                    if changed.is_err() || *shutdown_rx.borrow() {
                                        let _ = child.kill().await;
                                        break None;
                                    }
                                }
                                wait_res = child.wait() => {
                                    let err_txt = stderr_buf.read().await.trim().to_string();
                                    let msg = match wait_res {
                                        Ok(code) => {
                                            if err_txt.is_empty() {
                                                format!("SSH 反向隧道断开（退出码 {:?}），{} 秒后自动重连", code.code(), backoff_secs)
                                            } else {
                                                format!("SSH 反向隧道断开：{}（{} 秒后重连）", err_txt, backoff_secs)
                                            }
                                        }
                                        Err(e) => format!("等待 SSH 进程异常：{}", e),
                                    };
                                    break Some(msg);
                                }
                            }
                        };

                        if *shutdown_rx.borrow() {
                            break;
                        }
                        if let Some(msg) = exit_reason {
                            diagnostics.warn("companion", None, &msg);
                            let mut st = status.write().await;
                            st.state = "error".to_string();
                            st.detail = Some(msg);
                        }
                    }
                    Err(e) => {
                        let msg = format!("启动 /usr/bin/ssh 失败：{}", e);
                        diagnostics.warn("companion", None, &msg);
                        let mut st = status.write().await;
                        st.state = "error".to_string();
                        st.detail = Some(msg);
                    }
                }

                tokio::select! {
                    _ = sleep(Duration::from_secs(backoff_secs)) => {}
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                }
                backoff_secs = (backoff_secs * 2).min(20);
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

/// macOS 原生防空闲休眠保活（`caffeinate -di -w <pid>`），
/// 当且仅当用户启用伴侣网关并勾选防休眠时生效，停止网关或退出应用即自动释放。
pub struct SleepInhibitor {
    #[cfg(target_os = "macos")]
    child: Option<tokio::process::Child>,
}

impl SleepInhibitor {
    pub fn acquire() -> Option<Self> {
        #[cfg(target_os = "macos")]
        {
            let pid = std::process::id().to_string();
            let mut cmd = Command::new("/usr/bin/caffeinate");
            cmd.args(["-i", "-w", &pid])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true);
            match cmd.spawn() {
                Ok(child) => Some(Self { child: Some(child) }),
                Err(_) => None,
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    }

    pub async fn release(&mut self) {
        #[cfg(target_os = "macos")]
        if let Some(mut c) = self.child.take() {
            let _ = c.kill().await;
            let _ = c.wait().await;
        }
    }
}
