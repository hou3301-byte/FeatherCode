use crate::security::{is_forbidden_credential_path, validate_safe_path};
use std::path::{Component, Path, PathBuf};

/// 归一化 Linux 虚拟机挂载宿主机等价路径前缀（如 `/mnt/mac/Users/...` 与 `/Users/...`）
fn strip_vm_mount_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix("/mnt/mac/Users/") {
        return PathBuf::from(format!("/Users/{}", rest));
    }
    path.to_path_buf()
}

/// 校验目标路径是否在指定工作区根目录下（防止目录穿越读取工作区外文件）
pub fn ensure_within_workspace(workspace_root: &str, target_path: &str) -> Result<String, String> {
    let safe_root = validate_safe_path(workspace_root).map_err(|e| e.to_string())?;
    let safe_target = validate_safe_path(target_path).map_err(|e| e.to_string())?;

    let root = Path::new(&safe_root);
    let target = if Path::new(&safe_target).is_absolute() {
        Path::new(&safe_target).to_path_buf()
    } else {
        root.join(&safe_target)
    };

    let norm_root = normalize_lexical(root);
    let norm_target = normalize_lexical(&target);

    let within = norm_target.starts_with(&norm_root)
        || strip_vm_mount_prefix(&norm_target).starts_with(strip_vm_mount_prefix(&norm_root));

    if !within {
        return Err("目标路径超出当前工作区根目录，已拒绝访问".to_string());
    }
    Ok(norm_target.to_string_lossy().into_owned())
}

/// 校验单文件只读预览路径：
/// 1. 工作区内文件（含虚拟机挂载 `/mnt/mac/Users` ↔ `/Users` 等价路径）直接允许；
/// 2. 工作区外的 Agent 交付产物（位于 `/tmp`、`/var/tmp` 或用户主目录非隐藏业务目录下）在严格排除所有系统目录、隐藏配置目录（如 `~/.codex`、`~/.ssh`、`~/.aws`）与敏感凭证文件后允许只读预览；
/// 3. 任何 `..` 路径穿越、系统敏感目录（`/etc`、`/proc`、`/sys` 等）或凭证/密钥文件一律拒绝。
pub fn ensure_safe_preview_path(workspace_root: &str, target_path: &str) -> Result<String, String> {
    let safe_root = validate_safe_path(workspace_root).map_err(|e| e.to_string())?;
    let safe_target = validate_safe_path(target_path).map_err(|e| e.to_string())?;

    // 显式拒绝包含 `..` 路径穿越段的目标路径
    if Path::new(&safe_target)
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("检测到上级目录穿越路径，已拒绝访问".to_string());
    }

    let root = Path::new(&safe_root);
    let target = if Path::new(&safe_target).is_absolute() {
        Path::new(&safe_target).to_path_buf()
    } else {
        root.join(&safe_target)
    };
    let norm_root = normalize_lexical(root);
    let norm_target = normalize_lexical(&target);
    let norm_str = norm_target.to_string_lossy().into_owned();

    if is_forbidden_credential_path(&norm_str) || is_sensitive_preview_path(&norm_str) {
        return Err("目标路径属于受保护的系统或凭证文件，已拒绝访问".to_string());
    }

    // 1. 当前工作区内部（含虚拟机挂载等价路径）直接放行
    if norm_target.starts_with(&norm_root)
        || strip_vm_mount_prefix(&norm_target).starts_with(strip_vm_mount_prefix(&norm_root))
    {
        return Ok(norm_str);
    }

    // 2. `/tmp/`、`/var/tmp/` 或用户目录（`/home/<u1>/...`、`/Users/<u1>/...`、`/mnt/mac/Users/<u1>/...`）
    //    下非隐藏目录的交付产物文件允许只读预览
    let allowed_prefix = norm_str.starts_with("/tmp/")
        || norm_str.starts_with("/var/tmp/")
        || norm_str.starts_with("/home/")
        || norm_str.starts_with("/Users/")
        || norm_str.starts_with("/mnt/mac/Users/");

    if !allowed_prefix {
        return Err("目标路径超出允许预览范围，已拒绝访问".to_string());
    }

    // 工作区外禁止访问任何以 `.` 开头的隐藏目录或隐藏文件（如 `~/.codex`、`~/.ssh`、`~/.env`、`~/.zsh_history`）
    let has_hidden_segment = norm_target.components().any(|c| match c {
        Component::Normal(os) => os.to_string_lossy().starts_with('.'),
        _ => false,
    });
    if has_hidden_segment {
        return Err("工作区外的隐藏配置或凭证目录不允许预览，已拒绝访问".to_string());
    }

    Ok(norm_str)
}

fn is_sensitive_preview_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase().replace('\\', "/");
    let blocked_prefixes = [
        "/etc/",
        "/private/etc/",
        "/proc/",
        "/sys/",
        "/dev/",
        "/root/",
        "/var/db/",
    ];
    if blocked_prefixes.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    let blocked_segments = [
        "/.codex/",
        "/.gemini/",
        "/.ssh/",
        "/.aws/",
        "/.gnupg/",
        "/.kube/",
        "/.claude/",
        "/library/keychains/",
        "/library/cookies/",
    ];
    if blocked_segments.iter().any(|s| lower.contains(s)) {
        return true;
    }
    let file_name = lower.rsplit('/').next().unwrap_or("");
    file_name == ".env"
        || file_name.starts_with(".env.")
        || file_name.ends_with(".pem")
        || file_name.ends_with(".key")
        || file_name.ends_with(".p12")
}

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut stack = Vec::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if matches!(stack.last(), Some(Component::Normal(_))) {
                    stack.pop();
                }
            }
            other => stack.push(other),
        }
    }
    stack.iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ensure_within_workspace() {
        assert!(ensure_within_workspace("/home/devuser/app", "/home/devuser/app/src/main.ts").is_ok());
        assert!(ensure_within_workspace("/home/devuser/app", "src/main.ts").is_ok());
        assert!(ensure_within_workspace(
            "/mnt/mac/Users/devuser/dev/app",
            "/Users/devuser/dev/app/README.md"
        )
        .is_ok());
        assert!(ensure_within_workspace("/home/devuser/app", "../../etc/passwd").is_err());
        assert!(ensure_within_workspace("/home/devuser/app", "/home/devuser/.codex/auth.json").is_err());
    }

    #[test]
    fn test_ensure_safe_preview_path() {
        // 允许预览交付报告（工作区外 /tmp 或用户非隐藏业务目录）
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/tmp/audit-report.md"
        )
        .is_ok());
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/home/devuser/reports/final.md"
        )
        .is_ok());
        // 工作区内允许隐藏文件如 .git/index.lock 或 .gitignore
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/home/devuser/dev/demo-api/.gitignore"
        )
        .is_ok());
        // 严禁系统敏感路径、凭证与隐藏配置目录、路径穿越
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/etc/passwd").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/home/devuser/.codex/auth.json").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/home/devuser/.ssh/id_ed25519").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/home/devuser/.aws/credentials").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "../../etc/passwd").is_err());
    }
}
