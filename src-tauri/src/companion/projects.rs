use super::{json_err, json_ok, GatewaySharedState};
use crate::ssh::run_profile_command;
use crate::storage::{EnvKind, EnvProfile, WorkspaceProject};
use crate::workspace::ensure_safe_preview_path;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use std::path::Path as FsPath;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectRequest {
    path: String,
    new_directory: Option<String>,
}

fn checked_directory(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if !raw.starts_with('/')
        || raw.split('/').any(|part| part.starts_with('.'))
        || raw.contains('\\')
    {
        return Err("请选择可见目录的完整绝对路径".into());
    }
    let path = ensure_safe_preview_path("/", raw)?;
    if path == "/"
        || matches!(
            path.as_str(),
            "/etc" | "/private/etc" | "/dev" | "/proc" | "/sys" | "/var/db" | "/root"
        )
    {
        return Err("不能将系统根目录作为项目".into());
    }
    // 目录本身也要满足对其下文件的保护规则，例如 Library/Keychains。
    ensure_safe_preview_path("/", &format!("{path}/project"))?;
    Ok(path)
}

async fn resolve_project(
    profile: &EnvProfile,
    request: ProjectRequest,
    existing: &[WorkspaceProject],
) -> Result<String, String> {
    let parent = checked_directory(&request.path)?;
    let physical = match profile.kind {
        EnvKind::Local => {
            let real = tokio::fs::canonicalize(&parent)
                .await
                .map_err(|_| "无法访问所选目录")?;
            if !real.is_dir() {
                return Err("所选路径不是目录".into());
            }
            checked_directory(real.to_str().ok_or("路径编码不受支持")?)?
        }
        EnvKind::Ssh => {
            let (code, stdout, _) =
                run_profile_command(profile, "pwd", &["-P".into()], Some(&parent)).await?;
            if code != 0 {
                return Err("无法访问远程目录".into());
            }
            checked_directory(stdout.trim_end())?
        }
    };
    let dir = FsPath::new(&physical);
    let allowed = [
        "/Users",
        "/home",
        "/mnt",
        "/Volumes",
        "/tmp",
        "/private/tmp",
        "/var/tmp",
        "/private/var/tmp",
    ]
    .iter()
    .any(|root| dir.starts_with(root))
        || profile
            .default_cwd
            .iter()
            .chain(existing.iter().map(|p| &p.path))
            .any(|root| {
                let root = match profile.kind {
                    EnvKind::Local => match std::fs::canonicalize(root) {
                        Ok(path) => path,
                        Err(_) => return false,
                    },
                    EnvKind::Ssh => std::path::PathBuf::from(root),
                };
                root.parent().is_some() && root.is_absolute() && dir.starts_with(root)
            });
    if !allowed {
        return Err("请选择用户目录、挂载卷或已有项目内的路径".into());
    }
    let Some(name) = request.new_directory else {
        return Ok(parent);
    };
    let name = name.trim();
    if name.is_empty() || name.starts_with('.') || name.contains(['/', '\\']) || name.len() > 255 {
        return Err("请填写单个有效的文件夹名称".into());
    }
    let target = checked_directory(&format!("{physical}/{name}"))?;
    // 只创建明确选择的一个子目录。若已存在则报错，不覆盖、不递归创建。
    match profile.kind {
        EnvKind::Local => tokio::fs::create_dir(&target)
            .await
            .map_err(|err| match err.kind() {
                std::io::ErrorKind::AlreadyExists => "同名目录或文件已存在",
                _ => "创建目录失败，请检查写入权限",
            })?,
        EnvKind::Ssh => {
            let (code, _, _) = run_profile_command(profile, "mkdir", &[target], None).await?;
            if code != 0 {
                return Err("远程创建失败，请检查名称是否重复及写入权限".into());
            }
        }
    }
    Ok(format!("{parent}/{name}"))
}

pub(super) async fn save_project(
    State(state): State<Arc<GatewaySharedState>>,
    headers: HeaderMap,
    Path(env_id): Path<String>,
    Json(request): Json<ProjectRequest>,
) -> Response {
    if !state.verify_auth(&headers, None).await {
        return json_err(StatusCode::UNAUTHORIZED, "未登录");
    }
    let (profile, _) = match state.manager.get_connected_profile(&env_id).await {
        Ok(value) => value,
        Err(err) => return json_err(StatusCode::BAD_REQUEST, err),
    };
    let projects = match state.store.list_projects(&env_id) {
        Ok(value) => value,
        Err(err) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, err),
    };
    let path = match resolve_project(&profile, request, &projects).await {
        Ok(path) => path,
        Err(err) => return json_err(StatusCode::BAD_REQUEST, err),
    };
    let mut project = projects
        .into_iter()
        .find(|p| p.path == path)
        .unwrap_or_else(|| WorkspaceProject {
            id: format!("proj-{}", Uuid::new_v4()),
            env_id,
            name: path.rsplit('/').next().unwrap_or(&path).to_owned(),
            path,
            pinned: false,
            last_opened_at: 0,
        });
    project.last_opened_at = Utc::now().timestamp();
    match state.store.upsert_project(&project) {
        Ok(()) => json_ok(json!(project)),
        Err(err) => json_err(StatusCode::INTERNAL_SERVER_ERROR, err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_visible_absolute_project_paths() {
        for path in [
            "/",
            "repo",
            "/tmp/../etc",
            "/Users/user/.ssh",
            "/Users/user/Library/Keychains",
            "/tmp/a;b",
        ] {
            assert!(checked_directory(path).is_err(), "{path}");
        }
        assert_eq!(checked_directory("/tmp/新项目/").unwrap(), "/tmp/新项目");
    }

    #[tokio::test]
    async fn create_only_one_new_directory_and_preserve_existing_contents() {
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&path).unwrap();
        let profile = EnvProfile {
            id: "local".into(),
            name: "test".into(),
            kind: EnvKind::Local,
            agent_kind: Default::default(),
            ssh_host: None,
            ssh_user: None,
            ssh_port: None,
            codex_path: None,
            default_cwd: Some(path.to_string_lossy().into_owned()),
            options: Default::default(),
            use_daemon_proxy: false,
            created_at: 0,
            updated_at: 0,
        };
        let req = |name: &str| ProjectRequest {
            path: path.to_string_lossy().into_owned(),
            new_directory: Some(name.to_owned()),
        };
        for name in ["", "../bad", "nested/dir", ".hidden", "a;b"] {
            assert!(resolve_project(&profile, req(name), &[]).await.is_err());
        }
        let created = resolve_project(&profile, req("测试 A"), &[]).await.unwrap();
        assert!(FsPath::new(&created).is_dir());
        assert!(resolve_project(&profile, req("测试 A"), &[]).await.is_err());
        std::fs::remove_dir(created).unwrap();
        std::fs::remove_dir(path).unwrap();
    }
}
