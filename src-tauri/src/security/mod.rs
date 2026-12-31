use regex::Regex;
use std::sync::OnceLock;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SecurityError {
    #[error("SSH 主机名不合法，仅允许字母、数字、点号、下划线和连字符，且不能以 '-' 开头")]
    InvalidSshHost,
    #[error("SSH 用户名不合法")]
    InvalidSshUser,
    #[error("SSH 端口超出有效范围 (1-65535)")]
    InvalidSshPort,
    #[error("路径不合法，包含非法控制字符或危险片段")]
    InvalidPath,
    #[error("检测到不支持的敏感凭证路径访问")]
    ForbiddenSensitivePath,
}

/// 严格校验 SSH Host 别名或域名，防止 `-oProxyCommand=...` 等参数注入
pub fn validate_ssh_host(host: &str) -> Result<String, SecurityError> {
    let trimmed = host.trim();
    if trimmed.is_empty() || trimmed.len() > 253 || trimmed.starts_with('-') {
        return Err(SecurityError::InvalidSshHost);
    }
    let valid = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'));
    if !valid {
        return Err(SecurityError::InvalidSshHost);
    }
    Ok(trimmed.to_string())
}

pub fn validate_ssh_user(user: &str) -> Result<String, SecurityError> {
    let trimmed = user.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.starts_with('-') {
        return Err(SecurityError::InvalidSshUser);
    }
    let valid = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !valid {
        return Err(SecurityError::InvalidSshUser);
    }
    Ok(trimmed.to_string())
}

pub fn validate_ssh_port(port: u16) -> Result<u16, SecurityError> {
    if port == 0 {
        return Err(SecurityError::InvalidSshPort);
    }
    Ok(port)
}

/// 校验文件路径或二进制路径，禁止控制字符、换行和 Shell 元字符
pub fn validate_safe_path(path: &str) -> Result<String, SecurityError> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 {
        return Err(SecurityError::InvalidPath);
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '\0' | '`' | '$' | ';' | '|' | '&' | '>' | '<'))
    {
        return Err(SecurityError::InvalidPath);
    }
    // 禁止主动读取敏感认证凭证文件
    if is_forbidden_credential_path(trimmed) {
        return Err(SecurityError::ForbiddenSensitivePath);
    }
    Ok(trimmed.to_string())
}

/// 检查路径是否指向明确禁止访问的凭证/私钥文件
pub fn is_forbidden_credential_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase().replace('\\', "/");
    let forbidden_patterns = [
        "/.codex/auth.json",
        "/.ssh/id_",
        "/.ssh/known_hosts",
        "/.claude/.credentials",
        "/.claude/credentials",
        "/library/keychains/",
        "/library/cookies/",
        "/cookies.sqlite",
        "/login data",
    ];
    forbidden_patterns.iter().any(|p| lower.ends_with(p) || lower.contains(p))
}

/// 校验 Agent 可执行文件路径（仅允许纯二进制名 `codex`/`agy` 或合法绝对路径）
pub fn validate_codex_binary_path(path: &str) -> Result<String, SecurityError> {
    let trimmed = path.trim();
    if trimmed == "codex" || trimmed == "agy" {
        return Ok(trimmed.to_string());
    }
    if !trimmed.starts_with('/') {
        return Err(SecurityError::InvalidPath);
    }
    if trimmed.contains("..") {
        return Err(SecurityError::InvalidPath);
    }
    let valid = trimmed.chars().all(|c| {
        c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | '@' | '+')
    });
    if !valid {
        return Err(SecurityError::InvalidPath);
    }
    Ok(trimmed.to_string())
}

/// 对邮箱做可读脱敏（如 al***@example.com）
pub fn mask_email(email: &str) -> String {
    if let Some((local, domain)) = email.split_once('@') {
        let prefix: String = local.chars().take(2).collect();
        format!("{}***@{}", prefix, domain)
    } else {
        "***".to_string()
    }
}

/// 对诊断日志或错误文本中的敏感信息脱敏（Token、API Key、邮箱、Authorization 头）
pub fn redact_sensitive(input: &str) -> String {
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static KEY_RE: OnceLock<Regex> = OnceLock::new();
    static EMAIL_RE: OnceLock<Regex> = OnceLock::new();
    static SECRET_KV_RE: OnceLock<Regex> = OnceLock::new();

    let bearer_re = BEARER_RE.get_or_init(|| {
        Regex::new(r"(?i)(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}").expect("valid regex")
    });
    let key_re = KEY_RE.get_or_init(|| {
        Regex::new(r"\b(sk-[A-Za-z0-9_\-]{12,}|eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,})\b")
            .expect("valid regex")
    });
    let secret_kv_re = SECRET_KV_RE.get_or_init(|| {
        Regex::new(r#"(?i)("(?:access_token|refresh_token|id_token|api_key|password|cookie|authorization)"\s*:\s*")[^"]+""#)
            .expect("valid regex")
    });
    static QUERY_KEY_RE: OnceLock<Regex> = OnceLock::new();
    let query_key_re = QUERY_KEY_RE.get_or_init(|| {
        Regex::new(r"(?i)([?&](?:key|token|secret|api_key)=)[^&\s]+").expect("valid regex")
    });
    let email_re = EMAIL_RE.get_or_init(|| {
        Regex::new(r"\b([A-Za-z0-9._%+\-]{1,2})[A-Za-z0-9._%+\-]*@([A-Za-z0-9.\-]+\.[A-Za-z]{2,})\b")
            .expect("valid regex")
    });

    let s = bearer_re.replace_all(input, "${1}[REDACTED]");
    let s = key_re.replace_all(&s, "[REDACTED_TOKEN]");
    let s = secret_kv_re.replace_all(&s, "${1}[REDACTED]\"");
    let s = query_key_re.replace_all(&s, "${1}[REDACTED]");
    let s = email_re.replace_all(&s, "${1}***@${2}");
    s.into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_ssh_host_rejects_injection() {
        assert!(validate_ssh_host("my-dev-host").is_ok());
        assert!(validate_ssh_host("dev-box.internal").is_ok());
        assert!(validate_ssh_host("-oProxyCommand=id").is_err());
        assert!(validate_ssh_host("host; rm -rf /").is_err());
        assert!(validate_ssh_host("host $(whoami)").is_err());
        assert!(validate_ssh_host("").is_err());
    }

    #[test]
    fn test_forbidden_credential_paths() {
        assert!(validate_safe_path("/home/devuser/.codex/auth.json").is_err());
        assert!(validate_safe_path("/Users/devuser/.ssh/id_ed25519").is_err());
        assert!(validate_safe_path("/home/devuser/project/src/main.rs").is_ok());
    }

    #[test]
    fn test_redact_sensitive() {
        let raw = r#"Authorization: Bearer secret_token_1234567890 email=alice@example.com {"refresh_token":"abc12345"} sk-proj1234567890abcdef"#;
        let clean = redact_sensitive(raw);
        assert!(!clean.contains("secret_token_1234567890"));
        assert!(!clean.contains("alice@example.com"));
        assert!(!clean.contains("abc12345"));
        assert!(!clean.contains("sk-proj1234567890abcdef"));
        assert!(clean.contains("al***@example.com"));
    }

    #[test]
    fn test_codex_binary_path_validation() {
        assert!(validate_codex_binary_path("codex").is_ok());
        assert!(validate_codex_binary_path("/home/devuser/.local/bin/codex").is_ok());
        assert!(validate_codex_binary_path("/usr/bin/codex;id").is_err());
        assert!(validate_codex_binary_path("../codex").is_err());
    }
}
