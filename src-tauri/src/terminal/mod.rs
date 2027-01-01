use crate::protocol::AppEvent;
use crate::security::validate_safe_path;
use crate::ssh::build_ssh_base_args;
use crate::storage::{EnvKind, EnvProfile};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tokio::sync::RwLock;
use uuid::Uuid;

struct PtyHandle {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, PtyHandle>>>,
    event_channel: RwLock<Option<Channel<AppEvent>>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            event_channel: RwLock::new(None),
        }
    }

    pub async fn set_event_channel(&self, channel: Channel<AppEvent>) {
        let mut guard = self.event_channel.write().await;
        *guard = Some(channel);
    }

    /// 创建真实 POSIX PTY 交互式终端（支持本机登录 Shell 与 SSH `-tt` 远程登录 Shell）
    pub async fn spawn_pty(
        &self,
        profile: &EnvProfile,
        cwd: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> Result<String, String> {
        let safe_cwd = match cwd.filter(|s| !s.trim().is_empty()) {
            Some(dir) => Some(validate_safe_path(dir).map_err(|e| e.to_string())?),
            None => profile.default_cwd.clone(),
        };

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(8),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("分配系统 PTY 失败：{}", e))?;

        let cmd = match profile.kind {
            EnvKind::Local => {
                let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
                let mut builder = CommandBuilder::new(shell);
                builder.arg("-l");
                if let Some(home)=&profile.options.codex_home {builder.env("CODEX_HOME",home);}
                builder.env("TERM", "xterm-256color");
                builder.env("COLORTERM", "truecolor");
                if let Some(ref dir) = safe_cwd {
                    builder.cwd(dir);
                }
                builder
            }
            EnvKind::Ssh => {
                let host = profile
                    .ssh_host
                    .as_deref()
                    .ok_or_else(|| "SSH 环境缺少主机名配置".to_string())?;
                // 复用严格安全参数，把 -T 替换为 -tt 强制为远程交互式 Shell 分配 PTY
                let mut ssh_args = build_ssh_base_args(
                    host,
                    profile.ssh_user.as_deref(),
                    profile.ssh_port,
                    true,
                )?;
                if let Some(first) = ssh_args.first_mut() {
                    if first == "-T" {
                        *first = "-tt".to_string();
                    }
                }
                let mut builder = CommandBuilder::new("/usr/bin/ssh");
                for arg in &ssh_args {
                    builder.arg(arg);
                }
                if let Some(home)=&profile.options.codex_home {
                    profile.validate_launch()?;
                    builder.arg("export");
                    builder.arg(format!("CODEX_HOME={home}"));
                    builder.arg(";");
                    if safe_cwd.is_none(){builder.arg("exec \"${SHELL:-/bin/bash}\" -l");}
                }
                if let Some(ref dir) = safe_cwd {
                    // 安全单引号转义目录路径，进入目标项目目录后直接 exec 用户登录 Shell
                    let sq = format!("'{}'", dir.replace('\'', "'\"'\"'"));
                    builder.arg(format!("cd {} 2>/dev/null; exec ${{SHELL:-/bin/bash}} -l", sq));
                }
                builder.env("TERM", "xterm-256color");
                builder.env("COLORTERM", "truecolor");
                builder
            }
        };

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("启动交互式终端进程失败：{}", e))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("打开 PTY 读取流失败：{}", e))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("打开 PTY 写入流失败：{}", e))?;

        let session_id = format!("pty-{}", Uuid::new_v4());
        {
            let mut guard = self.sessions.lock().map_err(|_| "终端锁异常".to_string())?;
            guard.insert(
                session_id.clone(),
                PtyHandle {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        // 在阻塞线程池中持续读取 PTY 原始字节流（保留所有 ANSI 颜色、光标控制、UTF-8）
        let channel_opt = self.event_channel.read().await.clone();
        let sid_bg = session_id.clone();
        let env_id_bg = profile.id.clone();
        let sessions_bg = self.sessions.clone();

        tokio::task::spawn_blocking(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                        if let Some(ref ch) = channel_opt {
                            let _ = ch.send(AppEvent::TerminalOutput {
                                env_id: env_id_bg.clone(),
                                session_id: sid_bg.clone(),
                                data: chunk,
                            });
                        }
                    }
                    Err(_) => break,
                }
            }
            if let Ok(mut guard) = sessions_bg.lock() {
                if let Some(mut handle) = guard.remove(&sid_bg) {
                    let _ = handle.child.kill();
                }
            }
            if let Some(ref ch) = channel_opt {
                let _ = ch.send(AppEvent::TerminalExited {
                    env_id: env_id_bg,
                    session_id: sid_bg,
                });
            }
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let mut guard = self.sessions.lock().map_err(|_| "终端锁异常".to_string())?;
        let handle = guard
            .get_mut(session_id)
            .ok_or_else(|| "终端会话不存在或已关闭".to_string())?;
        handle
            .writer
            .write_all(data.as_bytes())
            .and_then(|_| handle.writer.flush())
            .map_err(|e| format!("写入终端失败：{}", e))
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let guard = self.sessions.lock().map_err(|_| "终端锁异常".to_string())?;
        let handle = guard
            .get(session_id)
            .ok_or_else(|| "终端会话不存在或已关闭".to_string())?;
        handle
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("调整终端尺寸失败：{}", e))
    }

    pub fn close(&self, session_id: &str) {
        if let Ok(mut guard) = self.sessions.lock() {
            if let Some(mut handle) = guard.remove(session_id) {
                let _ = handle.child.kill();
            }
        }
    }

    pub fn close_all(&self) {
        if let Ok(mut guard) = self.sessions.lock() {
            for (_, mut handle) in guard.drain() {
                let _ = handle.child.kill();
            }
        }
    }
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{AgentKind, EnvKind, EnvProfile};

    #[tokio::test]
    async fn test_local_pty_lifecycle_and_path_safety() {
        let mgr = TerminalManager::new();
        let profile = EnvProfile {
            id: "env-test-pty".into(),
            name: "Test Local".into(),
            kind: EnvKind::Local,
            agent_kind: AgentKind::Codex,
            ssh_host: None,
            ssh_user: None,
            ssh_port: None,
            codex_path: None,
            default_cwd: Some("/tmp".into()),
            options: Default::default(),
            use_daemon_proxy: false,
            created_at: 0,
            updated_at: 0,
        };

        // 验证带换行注入的路径会被拒绝
        let bad = mgr.spawn_pty(&profile, Some("/tmp\nrm -rf /"), 80, 24).await;
        assert!(bad.is_err());

        // 验证真实本机 POSIX PTY 创建、写入命令、调整尺寸与关闭释放
        let sid = mgr
            .spawn_pty(&profile, Some("/tmp"), 80, 24)
            .await
            .expect("spawn local PTY");
        mgr.write(&sid, "echo FEATHER_PTY_VERIFIED\n")
            .expect("write command to PTY");
        mgr.resize(&sid, 100, 30).expect("resize PTY");
        mgr.close(&sid);
        // 关闭后再次写入应返回错误，确认会话已彻底清理
        assert!(mgr.write(&sid, "pwd\n").is_err());
    }
}
