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
/// 不再对目录范围或隐藏目录设白名单围栏，允许预览本机或远程环境上的任意常规文件与相对路径；
/// 仅保留路径字符安全校验（防命令注入）与明确禁止接触的凭证/私钥/浏览器 Cookie 文件底线保护。
pub fn ensure_safe_preview_path(workspace_root: &str, target_path: &str) -> Result<String, String> {
    let safe_root = validate_safe_path(workspace_root).map_err(|e| e.to_string())?;
    let safe_target = validate_safe_path(target_path).map_err(|e| e.to_string())?;

    let root = Path::new(&safe_root);
    let target = if Path::new(&safe_target).is_absolute() {
        Path::new(&safe_target).to_path_buf()
    } else {
        root.join(&safe_target)
    };
    let norm_target = normalize_lexical(&target);
    let norm_str = norm_target.to_string_lossy().into_owned();

    if is_forbidden_credential_path(&norm_str) {
        return Err("目标路径属于受保护的凭证或私钥文件，已拒绝访问".to_string());
    }

    Ok(norm_str)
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
        // 允许预览任意普通目录与产物路径（含 /private/tmp、/var/folders、/data、.gemini、相对上级目录等）
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/tmp/audit-report.md"
        )
        .is_ok());
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/private/tmp/docs/guide.md"
        )
        .is_ok());
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/var/folders/ab/cd/T/screenshot.png"
        )
        .is_ok());
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/data/deliverables/bundle.zip"
        )
        .is_ok());
        assert!(ensure_safe_preview_path(
            "/home/devuser/dev/demo-api",
            "/home/devuser/.gemini/antigravity/brain/session-1/docs/guide.md"
        )
        .is_ok());
        assert_eq!(
            ensure_safe_preview_path("/home/devuser/dev/demo-api", "../shared/README.md").unwrap(),
            "/home/devuser/dev/shared/README.md"
        );
        // 依然严格拦截明确禁止接触的凭证与私钥文件
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/home/devuser/.codex/auth.json").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "/home/devuser/.ssh/id_ed25519").is_err());
        assert!(ensure_safe_preview_path("/home/devuser/dev/app", "../../.ssh/id_rsa").is_err());
        assert!(ensure_safe_preview_path("/Users/devuser/dev/app", "/Users/devuser/Library/Keychains/login.keychain-db").is_err());
    }
}
