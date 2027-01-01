use crate::diagnostics::DiagnosticsStore;
use crate::security::{redact_sensitive, validate_codex_binary_path};
use crate::ssh::build_ssh_base_args;
use crate::storage::{EnvKind, EnvProfile};
use serde::{Deserialize, Serialize};
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DisconnectReason {
    ClientClosed,
    SshChannelDropped,
    AppServerExited,
    SpawnFailed,
    TransportIoError,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportExitEvent {
    pub reason: DisconnectReason,
    pub exit_code: Option<i32>,
    pub detail: String,
    pub task_may_continue_remotely: bool,
}

pub struct StdioTransport {
    writer_tx: mpsc::Sender<String>,
    child: Arc<Mutex<Option<Child>>>,
    persistent: bool,
}

impl StdioTransport {
    /// 启动本地或 SSH 远程的官方 `codex app-server` stdio 传输通道
    pub async fn spawn(
        profile: &EnvProfile,
        resolved_codex_path: &str,
        diagnostics: Arc<DiagnosticsStore>,
    ) -> Result<
        (
            Self,
            mpsc::UnboundedReceiver<String>,
            mpsc::UnboundedReceiver<TransportExitEvent>,
        ),
        String,
    > {
        let safe_codex = validate_codex_binary_path(resolved_codex_path)
            .map_err(|e| format!("Codex 二进制路径校验失败：{}", e))?;

        profile.validate_launch()?;
        let args = profile.agent_args();
        let mut cmd = match profile.kind {
            EnvKind::Local => {
                let mut c = Command::new(&safe_codex);
                if let Some(home) = &profile.options.codex_home { c.env("CODEX_HOME", home); }
                c.args(&args);
                c
            }
            EnvKind::Ssh => {
                let base = build_ssh_base_args(
                    profile.ssh_host.as_deref().ok_or("SSH 环境缺少主机名")?,
                    profile.ssh_user.as_deref(), profile.ssh_port, true)?;
                let mut argv = vec![];
                if let Some(home) = &profile.options.codex_home {
                    argv.extend(["env".to_string(), format!("CODEX_HOME={home}")]);
                }
                argv.push(safe_codex.clone());
                argv.extend(args);
                if profile.options.persistent {
                    let mut c = Command::new("/usr/bin/python3");
                    c.args(["-I","-u","-c", include_str!("keepalive.py")])
                     .arg(serde_json::to_string(&base).unwrap()).arg(serde_json::to_string(&argv).unwrap()).arg(include_str!("remote.py"));
                    c
                } else {
                    let mut c = Command::new("/usr/bin/ssh");
                    c.args(&base).args(argv);
                    c
                }
            }
        };

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        diagnostics.info(
            "transport",
            Some(&profile.id),
            format!(
                "启动 Codex App Server 传输（模式: {:?}, 守护代理: {}, 路径: {}）",
                profile.kind, profile.use_daemon_proxy, safe_codex
            ),
        );

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动 Codex App Server 进程失败：{}", e))?;

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "无法获取子进程 stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "无法获取子进程 stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "无法获取子进程 stderr".to_string())?;

        let (writer_tx, mut writer_rx) = mpsc::channel::<String>(256);
        let (line_tx, line_rx) = mpsc::unbounded_channel::<String>();
        let (exit_tx, exit_rx) = mpsc::unbounded_channel::<TransportExitEvent>();

        let child_arc = Arc::new(Mutex::new(Some(child)));
        let stderr_tail = Arc::new(Mutex::new(String::new()));

        // 写协程：向 stdin 发送 NDJSON 行
        let env_id_w = profile.id.clone();
        let diag_w = diagnostics.clone();
        tokio::spawn(async move {
            while let Some(line) = writer_rx.recv().await {
                if let Err(e) = stdin.write_all(line.as_bytes()).await {
                    diag_w.error("transport", Some(&env_id_w), format!("写入 stdin 失败：{}", e));
                    break;
                }
                if !line.ends_with('\n') {
                    if let Err(e) = stdin.write_all(b"\n").await {
                        diag_w.error("transport", Some(&env_id_w), format!("写入换行失败：{}", e));
                        break;
                    }
                }
                if let Err(e) = stdin.flush().await {
                    diag_w.error("transport", Some(&env_id_w), format!("刷新 stdin 失败：{}", e));
                    break;
                }
            }
            let _ = stdin.shutdown().await;
        });

        // stderr 采集协程（全量脱敏记录，仅保留尾部用于退出诊断）
        let stderr_tail_c = stderr_tail.clone();
        let env_id_e = profile.id.clone();
        let diag_e = diagnostics.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let clean = redact_sensitive(&line);
                if !clean.trim().is_empty() {
                    diag_e.warn("stderr", Some(&env_id_e), &clean);
                    let mut guard = stderr_tail_c.lock().await;
                    if guard.len() > 2048 {
                        let mut start = guard.len() - 1024;
                        while !guard.is_char_boundary(start) {start+=1;}
                        *guard = guard[start..].to_string();
                    }
                    guard.push_str(&clean);
                    guard.push('\n');
                }
            }
        });

        // stdout 读取 + 退出监控协程
        let child_wait = child_arc.clone();
        let is_ssh = profile.kind == EnvKind::Ssh;
        let is_daemon = profile.use_daemon_proxy || profile.options.persistent;
        let env_id_r = profile.id.clone();
        let diag_r = diagnostics.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout).lines();
            loop {
                match reader.next_line().await {
                    Ok(Some(line)) => {
                        if !line.trim().is_empty() && line_tx.send(line).is_err() {
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        diag_r.error("transport", Some(&env_id_r), format!("读取 stdout 异常：{}", e));
                        break;
                    }
                }
            }

            let exit_code = {
                let mut guard = child_wait.lock().await;
                if let Some(mut c) = guard.take() {
                    match c.wait().await {
                        Ok(status) => status.code(),
                        Err(_) => None,
                    }
                } else {
                    None
                }
            };

            let err_summary = stderr_tail.lock().await.trim().to_string();
            let (reason, detail) = if is_ssh && exit_code == Some(255) {
                (
                    DisconnectReason::SshChannelDropped,
                    if err_summary.is_empty() {
                        "SSH 通道已断开（退出码 255）".to_string()
                    } else {
                        format!("SSH 通道已断开：{}", err_summary)
                    },
                )
            } else if exit_code == Some(0) {
                (
                    DisconnectReason::ClientClosed,
                    "Codex App Server 已正常退出".to_string(),
                )
            } else {
                (
                    DisconnectReason::AppServerExited,
                    if err_summary.is_empty() {
                        format!("Codex App Server 进程已退出（退出码 {:?}）", exit_code)
                    } else {
                        format!("Codex App Server 退出（退出码 {:?}）：{}", exit_code, err_summary)
                    },
                )
            };

            diag_r.warn("transport", Some(&env_id_r), &detail);
            let _ = exit_tx.send(TransportExitEvent {
                reason,
                exit_code,
                detail,
                // 只有在官方 daemon proxy 模式下，SSH 断开后远程 daemon 中的任务才可能继续运行
                task_may_continue_remotely: is_ssh && is_daemon,
            });
        });

        Ok((
            Self {
                writer_tx,
                child: child_arc,
                persistent: profile.options.persistent,
            },
            line_rx,
            exit_rx,
        ))
    }

    pub async fn send_line(&self, line: String) -> Result<(), String> {
        self.writer_tx
            .send(line)
            .await
            .map_err(|_| "传输通道已关闭，无法发送请求".to_string())
    }

    pub async fn shutdown(&self) {
        let mut guard = self.child.lock().await;
        if let Some(mut child) = guard.take() {
            if self.persistent {
                let _ = self.writer_tx.try_send("fc:close".into());
                if tokio::time::timeout(std::time::Duration::from_secs(2),child.wait()).await.is_ok(){return;}
            }
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }
}
