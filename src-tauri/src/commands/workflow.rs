use super::AppState;
use crate::security::validate_safe_path;
use crate::ssh::build_ssh_base_args;
use crate::storage::{EnvKind, EnvProfile};
use crate::workspace::ensure_within_workspace;
use std::process::Stdio;
use tauri::State;
use tokio::{io::AsyncWriteExt, process::Command};

// Unlike interactive preview, these bytes may become input for another agent.
// Only the explicitly configured artifact is read. Never follow links in the project.
const READ: &str = r#"import json, os, stat, sys
root, path = json.load(sys.stdin)
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
directory = os.open(root, flags)
parts = path.split("/")
for name in parts[:-1]:
    child = os.open(name, flags, dir_fd=directory)
    os.close(directory)
    directory = child
fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
info = os.fstat(fd)
if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
    sys.exit(2)
with os.fdopen(fd, "rb") as src:
    data = src.read(2097153)
if len(data) > 2097152 or b"\0" in data:
    sys.exit(3)
sys.stdout.buffer.write(data)
"#;

async fn read(profile: &EnvProfile, root: &str, path: &str) -> Result<String, String> {
    if !root.starts_with('/')
        || root.split('/').any(|s| s == "..")
        || path.split('/').any(|s| s.starts_with('.') || s.is_empty())
        || !matches!(
            path.rsplit_once('.')
                .map(|(_, s)| s.to_lowercase())
                .as_deref(),
            Some("txt" | "md" | "markdown" | "csv" | "json")
        )
    {
        return Err("请使用项目内普通文本文件的相对路径".into());
    }
    let full = ensure_within_workspace(root, path)?;
    validate_safe_path(&full).map_err(|e| e.to_string())?;
    let mut command = match profile.kind {
        EnvKind::Local => {
            let mut c = Command::new("/usr/bin/python3");
            c.args(["-I", "-c", READ]);
            c
        }
        EnvKind::Ssh => {
            let mut c = Command::new("/usr/bin/ssh");
            c.args(build_ssh_base_args(
                profile.ssh_host.as_deref().ok_or("缺少 SSH 主机")?,
                profile.ssh_user.as_deref(),
                profile.ssh_port,
                false,
            )?);
            c.args(["python3", "-I", "-c"]).arg(format!("'{READ}'"));
            c
        }
    };
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "无法启动文件读取程序，请检查 Python 3 或 SSH")?;
    let bytes = serde_json::to_vec(&(root, path)).map_err(|_| "路径无效")?;
    if let Some(mut input) = child.stdin.take() {
        input
            .write_all(&bytes)
            .await
            .map_err(|_| "无法传递交付路径")?;
    }
    let out = child
        .wait_with_output()
        .await
        .map_err(|_| "未取得交付文件")?;
    if !out.status.success() {
        return Err(
            "请检查交付路径和 Python 3。仅支持 2 MB 以内的普通文本文件，不能使用链接".into(),
        );
    }
    let text = String::from_utf8(out.stdout).map_err(|_| "交付文件必须为 UTF-8 文本")?;
    if text.trim().is_empty() {
        return Err("交付文件为空".into());
    }
    Ok(text)
}

#[tauri::command]
pub async fn workflow_output(
    state: State<'_, AppState>,
    env_id: String,
    cwd: String,
    path: String,
) -> Result<String, String> {
    let (profile, _) = state.manager.get_connected_profile(&env_id).await?;
    tokio::time::timeout(
        std::time::Duration::from_secs(30),
        read(&profile, &cwd, &path),
    )
    .await
    .map_err(|_| "读取交付文件超时")?
}
#[tokio::test]
async fn reads_only_regular_project_text() {
    use std::{fs, os::unix::fs::symlink, path::Path};
    let store = crate::storage::LocalStore::open(Path::new(":memory:")).unwrap();
    let p = store.get_env_profile("env-local-mac").unwrap().unwrap();
    let home = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let root = home.to_str().unwrap();
    fs::create_dir_all(home.join("draft")).unwrap();
    fs::write(home.join("draft/a.md"), "原文\n").unwrap();
    symlink("draft", home.join("other")).unwrap();
    symlink("draft/a.md", home.join("link.md")).unwrap();
    assert_eq!(read(&p, root, "draft/a.md").await.unwrap(), "原文\n");
    for path in [
        "../a.md",
        "/draft/a.md",
        "other/a.md",
        "link.md",
        "auth.json",
        ".hidden/a.md",
    ] {
        assert!(read(&p, root, path).await.is_err())
    }
    fs::remove_dir_all(home).unwrap();
}
