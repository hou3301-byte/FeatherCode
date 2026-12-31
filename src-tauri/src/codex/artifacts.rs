use super::{EnvKind, EnvironmentManager};
use crate::{security::validate_safe_path, workspace::ensure_safe_preview_path};

fn expand_tilde_path(target: &str, home: Option<&str>) -> String {
    let trimmed = target.trim();
    if let Some(home_dir) = home.filter(|h| !h.is_empty()) {
        let clean_home = home_dir.trim_end_matches('/');
        if trimmed == "~" {
            return clean_home.to_string();
        }
        if let Some(rest) = trimmed.strip_prefix("~/") {
            return format!("{}/{}", clean_home, rest);
        }
    }
    trimmed.to_string()
}

impl EnvironmentManager {
    // 预览、系统打开和手机原始文件共用同一路径规范化与凭证底线校验；
    // 不再限制目录范围，支持本机/远程任意常规文件、AGY 产物与 ~ 主目录路径。
    pub(crate) async fn preview_target(
        &self,
        env: &str,
        root: &str,
        target: &str,
    ) -> Result<(String, Option<Vec<u8>>), String> {
        let root = validate_safe_path(root).map_err(|e| e.to_string())?;
        let raw_target = validate_safe_path(target).map_err(|e| e.to_string())?;

        let expanded_target = if raw_target == "~" || raw_target.starts_with("~/") {
            let env_home = match self.get_runtime(env).await {
                Ok(rt) => {
                    let guard = rt.lock().await;
                    guard.home.clone().or_else(|| {
                        if guard.profile.kind == EnvKind::Local {
                            std::env::var("HOME").ok()
                        } else {
                            None
                        }
                    })
                }
                Err(_) => std::env::var("HOME").ok(),
            };
            expand_tilde_path(&raw_target, env_home.as_deref())
        } else {
            raw_target
        };

        let checked = ensure_safe_preview_path(&root, &expanded_target)?;
        Ok((checked, None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expand_tilde_preserves_non_tilde_paths() {
        assert_eq!(
            expand_tilde_path("~/docs/研发自测指南.md", Some("/Users/momo")),
            "/Users/momo/docs/研发自测指南.md"
        );
        assert_eq!(
            expand_tilde_path("~", Some("/home/dev/")),
            "/home/dev"
        );
        assert_eq!(
            expand_tilde_path("/data/reports/a.md", Some("/home/dev")),
            "/data/reports/a.md"
        );
        assert_eq!(
            expand_tilde_path("relative/a.md", None),
            "relative/a.md"
        );
    }

    #[test]
    fn preview_allows_general_paths_and_blocks_credentials() {
        assert!(ensure_safe_preview_path(
            "/home/test/repo",
            "/home/test/.gemini/antigravity/brain/abc/docs/研发自测指南.md"
        )
        .is_ok());
        assert!(ensure_safe_preview_path("/home/test/repo", "/opt/output/bundle.zip").is_ok());
        assert!(ensure_safe_preview_path("/", "/home/test/.codex/auth.json").is_err());
        assert!(ensure_safe_preview_path("/", "/home/test/.ssh/id_ed25519").is_err());
    }
}
