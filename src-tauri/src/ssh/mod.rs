use crate::security::{
    redact_sensitive, validate_codex_binary_path, validate_ssh_host, validate_ssh_port,
    validate_ssh_user,
};
use crate::storage::{AgentKind, EnvKind, EnvProfile};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostEntry {
    pub alias: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentProbeResult {
    pub ok: bool,
    pub codex_path: Option<String>,
    pub codex_version: Option<String>,
    pub supports_app_server: bool,
    pub supports_daemon: bool,
    pub remote_os: Option<String>,
    pub remote_hostname: Option<String>,
    pub remote_home: Option<String>,
    pub message: String,
    pub diagnostic_detail: Option<String>,
}

/// 只读解析 ~/.ssh/config，返回用户已配置的 Host 别名（绝不读取任何私钥内容）
pub fn list_ssh_config_hosts() -> Vec<SshHostEntry> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let config_path = home.join(".ssh").join("config");
    let Ok(content) = std::fs::read_to_string(config_path) else {
        return Vec::new();
    };
    parse_ssh_config(&content)
}

pub fn parse_ssh_config(content: &str) -> Vec<SshHostEntry> {
    let mut hosts: Vec<SshHostEntry> = Vec::new();
    let mut current_indices: Vec<usize> = Vec::new();

    for raw_line in content.lines() {
        let line = raw_line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(keyword) = parts.next() else {
            continue;
        };
        let kw_lower = keyword.to_ascii_lowercase();
        let rest: Vec<&str> = parts.collect();
        if rest.is_empty() {
            continue;
        }
        match kw_lower.as_str() {
            "host" => {
                current_indices.clear();
                for alias in rest {
                    if alias.contains('*') || alias.contains('?') || alias.starts_with('!') {
                        continue;
                    }
                    if validate_ssh_host(alias).is_ok() {
                        hosts.push(SshHostEntry {
                            alias: alias.to_string(),
                            host_name: None,
                            user: None,
                            port: None,
                        });
                        current_indices.push(hosts.len() - 1);
                    }
                }
            }
            "hostname" => {
                for &idx in &current_indices {
                    hosts[idx].host_name = Some(rest[0].to_string());
                }
            }
            "user" => {
                for &idx in &current_indices {
                    hosts[idx].user = Some(rest[0].to_string());
                }
            }
            "port" => {
                if let Ok(port) = rest[0].parse::<u16>() {
                    for &idx in &current_indices {
                        hosts[idx].port = Some(port);
                    }
                }
            }
            _ => {}
        }
    }

    hosts
}

/// 构造安全的 OpenSSH 基础参数（严禁关闭 StrictHostKeyChecking）
pub fn build_ssh_base_args(
    host: &str,
    user: Option<&str>,
    port: Option<u16>,
    keepalive: bool,
) -> Result<Vec<String>, String> {
    let valid_host = validate_ssh_host(host).map_err(|e| e.to_string())?;
    let mut args = vec![
        "-T".to_string(),
        "-o".to_string(),
        "BatchMode=yes".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
    ];
    if keepalive {
        args.push("-o".to_string());
        args.push("ServerAliveInterval=15".to_string());
        args.push("-o".to_string());
        args.push("ServerAliveCountMax=3".to_string());
    }
    if let Some(p) = port {
        let valid_port = validate_ssh_port(p).map_err(|e| e.to_string())?;
        args.push("-p".to_string());
        args.push(valid_port.to_string());
    }
    if let Some(u) = user.filter(|u| !u.trim().is_empty()) {
        let valid_user = validate_ssh_user(u).map_err(|e| e.to_string())?;
        args.push("-l".to_string());
        args.push(valid_user);
    }
    args.push(valid_host);
    Ok(args)
}

/// 探测本机 macOS 上的官方 Agent CLI（Codex 或 AGY）
pub async fn probe_local_agent(
    agent_kind: AgentKind,
    custom_path: Option<&str>,
) -> EnvironmentProbeResult {
    let bin_name = match agent_kind {
        AgentKind::Codex => "codex",
        AgentKind::Agy => "agy",
        AgentKind::Acp => "acp",
    };
    let subcmd = match agent_kind {
        AgentKind::Codex => "app-server",
        AgentKind::Agy | AgentKind::Acp => "acp",
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(custom) = custom_path.filter(|s| !s.trim().is_empty()) {
        match validate_codex_binary_path(custom) {
            Ok(p) => candidates.push(PathBuf::from(p)),
            Err(e) => {
                return EnvironmentProbeResult {
                    ok: false,
                    codex_path: None,
                    codex_version: None,
                    supports_app_server: false,
                    supports_daemon: false,
                    remote_os: Some(std::env::consts::OS.to_string()),
                    remote_hostname: None,
                    remote_home: dirs::home_dir().map(|p| p.to_string_lossy().into_owned()),
                    message: format!("自定义 {} 路径校验失败：{}", bin_name, e),
                    diagnostic_detail: None,
                };
            }
        }
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(format!(".local/bin/{}", bin_name)));
        candidates.push(home.join(format!(".cargo/bin/{}", bin_name)));
    }
    candidates.push(PathBuf::from(format!("/opt/homebrew/bin/{}", bin_name)));
    candidates.push(PathBuf::from(format!("/usr/local/bin/{}", bin_name)));
    candidates.push(PathBuf::from(bin_name));

    for candidate in candidates {
        let cmd_str = candidate.to_string_lossy().into_owned();
        if cmd_str != bin_name && !candidate.exists() {
            continue;
        }
        let out = Command::new(&cmd_str)
            .arg("--version")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .await;
        if let Ok(output) = out {
            if output.status.success() {
                let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let help_out = Command::new(&cmd_str)
                    .args([subcmd, "--help"])
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .output()
                    .await;
                let (supports_proto, supports_daemon) = match help_out {
                    Ok(h) if h.status.success() => {
                        let txt = String::from_utf8_lossy(&h.stdout);
                        (true, agent_kind == AgentKind::Codex && txt.contains("daemon"))
                    }
                    _ => (false, false),
                };
                return EnvironmentProbeResult {
                    ok: supports_proto,
                    codex_path: Some(cmd_str),
                    codex_version: Some(version),
                    supports_app_server: supports_proto,
                    supports_daemon,
                    remote_os: Some(std::env::consts::OS.to_string()),
                    remote_hostname: Some("localhost".to_string()),
                    remote_home: dirs::home_dir().map(|p| p.to_string_lossy().into_owned()),
                    message: if supports_proto {
                        format!("本机 {} CLI 检测通过", bin_name)
                    } else {
                        format!("检测到本机 {} CLI，但当前版本不支持 {} 子命令", bin_name, subcmd)
                    },
                    diagnostic_detail: None,
                };
            }
        }
    }

    EnvironmentProbeResult {
        ok: false,
        codex_path: None,
        codex_version: None,
        supports_app_server: false,
        supports_daemon: false,
        remote_os: Some(std::env::consts::OS.to_string()),
        remote_hostname: Some("localhost".to_string()),
        remote_home: dirs::home_dir().map(|p| p.to_string_lossy().into_owned()),
        message: format!(
            "本机未检测到 {} CLI，可安装本地版本或在设置中添加 SSH 远程主机",
            bin_name
        ),
        diagnostic_detail: Some(format!(
            "已检查 ~/.local/bin/{0}、~/.cargo/bin/{0}、/opt/homebrew/bin/{0}、/usr/local/bin/{0} 与 PATH",
            bin_name
        )),
    }
}

/// 探测 SSH 远程环境中的官方 Agent CLI（Codex 或 AGY，固定只读脚本通过 stdin 传入，不拼接用户输入）
pub async fn probe_ssh_agent(
    agent_kind: AgentKind,
    host: &str,
    user: Option<&str>,
    port: Option<u16>,
    custom_path: Option<&str>,
) -> EnvironmentProbeResult {
    let bin_name = match agent_kind {
        AgentKind::Codex => "codex",
        AgentKind::Agy => "agy",
        AgentKind::Acp => "acp",
    };
    let subcmd = match agent_kind {
        AgentKind::Codex => "app-server",
        AgentKind::Agy | AgentKind::Acp => "acp",
    };

    let base_args = match build_ssh_base_args(host, user, port, false) {
        Ok(a) => a,
        Err(e) => {
            return EnvironmentProbeResult {
                ok: false,
                codex_path: None,
                codex_version: None,
                supports_app_server: false,
                supports_daemon: false,
                remote_os: None,
                remote_hostname: None,
                remote_home: None,
                message: format!("SSH 参数校验失败：{}", e),
                diagnostic_detail: None,
            };
        }
    };

    let validated_custom = match custom_path.filter(|s| !s.trim().is_empty()) {
        Some(p) => match validate_codex_binary_path(p) {
            Ok(v) => Some(v),
            Err(e) => {
                return EnvironmentProbeResult {
                    ok: false,
                    codex_path: None,
                    codex_version: None,
                    supports_app_server: false,
                    supports_daemon: false,
                    remote_os: None,
                    remote_hostname: None,
                    remote_home: None,
                    message: format!("自定义 {} 路径校验失败：{}", bin_name, e),
                    diagnostic_detail: None,
                };
            }
        },
        None => None,
    };

    // 静态固定探测脚本：$1=bin_name, $2=subcmd, $3=optional custom path
    let probe_script = r#"
BIN="$1"
SUB="$2"
CUSTOM="$3"
FOUND=""
if [ -n "$CUSTOM" ] && [ -x "$CUSTOM" ]; then
  FOUND="$CUSTOM"
else
  for p in "$HOME/.local/bin/$BIN" "$HOME/.cargo/bin/$BIN" "/usr/local/bin/$BIN" "/opt/homebrew/bin/$BIN"; do
    if [ -x "$p" ]; then
      FOUND="$p"
      break
    fi
  done
  if [ -z "$FOUND" ]; then
    FOUND=$(command -v "$BIN" 2>/dev/null || true)
  fi
fi
printf 'HOST=%s\n' "$(hostname 2>/dev/null || echo unknown)"
printf 'OS=%s\n' "$(uname -s 2>/dev/null || echo unknown)"
printf 'HOME=%s\n' "$HOME"
printf 'PATH_BIN=%s\n' "$FOUND"
if [ -n "$FOUND" ]; then
  printf 'VERSION=%s\n' "$("$FOUND" --version 2>&1 | head -n 1)"
  if HELP_OUT="$("$FOUND" "$SUB" --help 2>&1)"; then
    printf 'APP_SERVER=1\n'
    case "$HELP_OUT" in
      *daemon*) printf 'DAEMON=1\n' ;;
      *) printf 'DAEMON=0\n' ;;
    esac
  else
    printf 'APP_SERVER=0\n'
    printf 'DAEMON=0\n'
  fi
fi
"#;

    let mut cmd = Command::new("/usr/bin/ssh");
    cmd.args(&base_args)
        .arg("sh")
        .arg("-s")
        .arg("--")
        .arg(bin_name)
        .arg(subcmd);
    if let Some(ref custom) = validated_custom {
        cmd.arg(custom);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output_res = match cmd.spawn() {
        Ok(mut child) => {
            if let Some(mut stdin) = child.stdin.take() {
                use tokio::io::AsyncWriteExt;
                let _ = stdin.write_all(probe_script.as_bytes()).await;
                let _ = stdin.shutdown().await;
            }
            child.wait_with_output().await
        }
        Err(e) => Err(e),
    };

    match output_res {
        Ok(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout).to_string();
            let stderr = redact_sensitive(&String::from_utf8_lossy(&output.stderr));
            if !output.status.success() {
                let hint = if stderr.contains("Host key verification failed") {
                    "SSH 主机密钥校验失败，请先在终端手工确认该主机的 known_hosts 指纹（FeatherCode 不会自动关闭主机校验）。"
                } else if stderr.contains("Permission denied") {
                    "SSH 认证失败，请检查 ~/.ssh/config、SSH Key 或 ssh-agent 状态。"
                } else if stderr.contains("Operation timed out") || stderr.contains("Could not resolve") {
                    "SSH 连接超时或主机无法解析，请确认远程主机或虚拟机运行状态与网络连接。"
                } else {
                    "SSH 连接远程主机失败，请查看诊断详情。"
                };
                return EnvironmentProbeResult {
                    ok: false,
                    codex_path: None,
                    codex_version: None,
                    supports_app_server: false,
                    supports_daemon: false,
                    remote_os: None,
                    remote_hostname: None,
                    remote_home: None,
                    message: hint.to_string(),
                    diagnostic_detail: Some(stderr),
                };
            }

            let mut remote_hostname = None;
            let mut remote_os = None;
            let mut remote_home = None;
            let mut codex_path = None;
            let mut codex_version = None;
            let mut supports_app_server = false;
            let mut supports_daemon = false;

            for line in stdout.lines() {
                if let Some((k, v)) = line.split_once('=') {
                    let val = v.trim();
                    match k {
                        "HOST" if !val.is_empty() => remote_hostname = Some(val.to_string()),
                        "OS" if !val.is_empty() => remote_os = Some(val.to_string()),
                        "HOME" if !val.is_empty() => remote_home = Some(val.to_string()),
                        "PATH_BIN" if !val.is_empty() => codex_path = Some(val.to_string()),
                        "VERSION" if !val.is_empty() => codex_version = Some(val.to_string()),
                        "APP_SERVER" => supports_app_server = val == "1",
                        "DAEMON" => supports_daemon = val == "1",
                        _ => {}
                    }
                }
            }

            let ok = codex_path.is_some() && supports_app_server;
            let message = if ok {
                format!(
                    "SSH 连接成功，已定位 {} ({})",
                    codex_path.as_deref().unwrap_or(bin_name),
                    codex_version.as_deref().unwrap_or("未知版本")
                )
            } else if codex_path.is_none() {
                format!(
                    "SSH 已连通，但未在常见路径及非交互 PATH 中找到 {}，请在环境设置中指定可执行文件绝对路径",
                    bin_name
                )
            } else {
                format!(
                    "SSH 已连通并检测到 {}，但当前版本不支持 {} 子命令",
                    bin_name, subcmd
                )
            };

            EnvironmentProbeResult {
                ok,
                codex_path,
                codex_version,
                supports_app_server,
                supports_daemon,
                remote_os,
                remote_hostname,
                remote_home,
                message,
                diagnostic_detail: if stderr.trim().is_empty() {
                    None
                } else {
                    Some(stderr)
                },
            }
        }
        Err(e) => EnvironmentProbeResult {
            ok: false,
            codex_path: None,
            codex_version: None,
            supports_app_server: false,
            supports_daemon: false,
            remote_os: None,
            remote_hostname: None,
            remote_home: None,
            message: format!("无法启动系统 OpenSSH：{}", e),
            diagnostic_detail: None,
        },
    }
}

/// 在指定环境（本地或 SSH）安全执行单次 argv 命令（供 AGY 辅助查询及工作区只读 Git/文件访问使用）
pub async fn run_profile_command(
    profile: &EnvProfile,
    program: &str,
    args: &[String],
    cwd: Option<&str>,
) -> Result<(i32, String, String), String> {
    let output = match profile.kind {
        EnvKind::Local => {
            let mut cmd = Command::new(program);
            cmd.args(args);
            if let Some(dir) = cwd {
                cmd.current_dir(dir);
            }
            cmd.stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .await
                .map_err(|e| format!("执行本地命令失败：{}", e))?
        }
        EnvKind::Ssh => {
            let host = profile
                .ssh_host
                .as_deref()
                .ok_or_else(|| "SSH 环境缺少主机名".to_string())?;
            let base_args = build_ssh_base_args(
                host,
                profile.ssh_user.as_deref(),
                profile.ssh_port,
                false,
            )?;
            // 通过 stdin 传递固定极简包装器，用 shell single-quote 对每个 argv 精确转义，杜绝注入
            fn sq(s: &str) -> String {
                format!("'{}'", s.replace('\'', "'\"'\"'"))
            }
            let mut line = String::new();
            if let Some(dir) = cwd {
                line.push_str(&format!("cd {} && ", sq(dir)));
            }
            line.push_str(&sq(program));
            for a in args {
                line.push(' ');
                line.push_str(&sq(a));
            }
            line.push('\n');

            let mut cmd = Command::new("/usr/bin/ssh");
            cmd.args(&base_args)
                .arg("sh")
                .arg("-s")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let mut child = cmd.spawn().map_err(|e| format!("启动 SSH 命令失败：{}", e))?;
            if let Some(mut stdin) = child.stdin.take() {
                use tokio::io::AsyncWriteExt;
                let _ = stdin.write_all(line.as_bytes()).await;
                let _ = stdin.shutdown().await;
            }
            child
                .wait_with_output()
                .await
                .map_err(|e| format!("等待 SSH 命令结束失败：{}", e))?
        }
    };

    let code = output.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = redact_sensitive(&String::from_utf8_lossy(&output.stderr));
    Ok((code, stdout, stderr))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ssh_config_ignores_wildcards_and_reads_fields() {
        let sample = r#"
# comment
Host dev-box.local my-dev-host
    HostName dev-box.internal
    User devuser
    Port 2222

Host *
    User defaultuser
    IdentityFile ~/.ssh/id_rsa
"#;
        let hosts = parse_ssh_config(sample);
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0].alias, "dev-box.local");
        assert_eq!(hosts[1].alias, "my-dev-host");
        assert_eq!(hosts[1].host_name.as_deref(), Some("dev-box.internal"));
        assert_eq!(hosts[1].user.as_deref(), Some("devuser"));
        assert_eq!(hosts[1].port, Some(2222));
    }

    #[test]
    fn test_build_ssh_base_args_never_disables_host_key_checking() {
        let args = build_ssh_base_args("my-dev-host", Some("devuser"), Some(22), true).unwrap();
        let joined = args.join(" ");
        assert!(!joined.contains("StrictHostKeyChecking=no"));
        assert!(!joined.contains("UserKnownHostsFile=/dev/null"));
        assert!(joined.contains("ServerAliveInterval=15"));
        assert!(joined.contains("BatchMode=yes"));
    }
}
