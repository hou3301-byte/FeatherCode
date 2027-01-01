use crate::storage::{AgentKind, EnvKind, EnvProfile};
use crate::security::validate_codex_binary_path;

impl EnvProfile {
    pub fn validate_launch(&self) -> Result<(), String> {
        if self.options.persistent && self.kind != EnvKind::Ssh {
            return Err("远程保活仅适用于 SSH 环境".into());
        }
        if self.agent_kind == AgentKind::Acp {
            let bin = self.codex_path.as_deref().unwrap_or("");
            if bin.trim()!=bin || !bin.starts_with('/') || validate_codex_binary_path(bin).is_err() {
                return Err("请指定可信 ACP 可执行文件的绝对路径".into());
            }
            if self.options.acp_args.len()>12 || !self.options.acp_args.iter().all(|s| safe_arg(s)) {
                return Err("ACP 参数须为独立短参数，不支持脚本、凭证、引号或 Shell 字符".into());
            }
        }
        if let Some(home) = &self.options.codex_home {
            if self.agent_kind != AgentKind::Codex || !home.starts_with('/') || home.len()<3 || home.trim()!=home || home.contains("..") ||
                validate_codex_binary_path(home).is_err() {
                return Err("CODEX_HOME 必须是目标主机上独立的绝对目录".into());
            }
        }
        Ok(())
    }

    pub fn agent_args(&self) -> Vec<String> {
        match self.agent_kind {
            AgentKind::Codex => vec!["app-server".into(), if self.use_daemon_proxy {"proxy"} else {"--stdio"}.into()],
            AgentKind::Agy => vec!["acp".into(), "--stdio".into(), "--disable-telemetry".into()],
            AgentKind::Acp => self.options.acp_args.clone(),
        }
    }
}

fn safe_arg(s:&str)->bool {
    !s.is_empty() && s.len()<=128 && !s.contains("..") &&
        s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./=:".contains(&b))
}

#[test]
fn acp_arguments_are_single_words(){
    for s in ["acp","--stdio","--mode=default"] {assert!(safe_arg(s));}
    for s in ["","a b","$(id)","a;b","x\ny","*","../x","&"] {assert!(!safe_arg(s));}
}
