use super::{AgentKind, EnvKind, EnvironmentManager};
use crate::{
    security::validate_safe_path, ssh::run_profile_command, workspace::ensure_safe_preview_path,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::path::Path;
use uuid::Uuid;

const BRAIN: &str = ".gemini/antigravity-cli/brain";
const LIMIT: usize = 15 * 1024 * 1024;
const DENIED: &str = "仅允许预览当前项目中已知 AGY 会话生成的普通文档或图片";

// 只接受 CLI 会话产物，不开放 .gemini 目录枚举、配置、元数据或任意嵌套路径。
fn artifact_parts<'a>(home: &Path, target: &'a Path) -> Option<(&'a str, &'a str)> {
    if !home.is_absolute() || !target.is_absolute() {
        return None;
    }
    let mut parts = target.strip_prefix(home.join(BRAIN)).ok()?.iter();
    let id = parts.next()?.to_str()?;
    let file = parts.next()?.to_str()?;
    if parts.next().is_some()
        || file.starts_with('.')
        || file.contains('\\')
        || Uuid::parse_str(id).ok()?.to_string() != id
    {
        return None;
    }
    match target.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "md" | "markdown" | "txt" | "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "docx"
        | "xlsx" | "pptx" | "csv" => Some((id, file)),
        _ => None,
    }
}

impl EnvironmentManager {
    // 预览、系统打开和手机原始文件共用同一检查。产物直接返回安全读取的字节，避免二次解析路径。
    pub(crate) async fn preview_target(
        &self,
        env: &str,
        root: &str,
        target: &str,
    ) -> Result<(String, Option<Vec<u8>>), String> {
        let root = validate_safe_path(root).map_err(|e| e.to_string())?;
        let target = validate_safe_path(target).map_err(|e| e.to_string())?;
        let path = Path::new(&root).join(&target);
        if !path.iter().any(|p| p.eq_ignore_ascii_case(".gemini")) {
            return ensure_safe_preview_path(&root, &target).map(|path| (path, None));
        }
        if target.ends_with('/') || path.iter().any(|p| p == "..") {
            return Err(DENIED.into());
        }
        let rt = self.get_runtime(env).await?;
        let (profile, home, id, file) = {
            let guard = rt.lock().await;
            if guard.profile.agent_kind != AgentKind::Agy || guard.state != "connected" {
                return Err(DENIED.into());
            }
            let home = guard.home.as_deref().ok_or(DENIED)?;
            let (id, file) = artifact_parts(Path::new(home), &path).ok_or(DENIED)?;
            let cwd = self
                .store
                .thread_project(env, id)?
                .or_else(|| guard.agy_session_cwds.get(id).cloned())
                .ok_or(DENIED)?;
            if Path::new(&cwd) != Path::new(&root) {
                return Err(DENIED.into());
            }
            (
                guard.profile.clone(),
                home.to_owned(),
                id.to_owned(),
                file.to_owned(),
            )
        };
        let bytes = match profile.kind {
            EnvKind::Local => {
                tokio::task::spawn_blocking(move || read_local(Path::new(&home), &id, &file))
                    .await
                    .map_err(|_| "读取 AGY 产物失败")?
                    .map_err(|_| "无法读取 AGY 产物，请确认文件存在、不是链接且不超过 15 MiB")?
            }
            EnvKind::Ssh => {
                let args = [
                    "-I".into(),
                    "-S".into(),
                    "-c".into(),
                    READ_REMOTE.into(),
                    home,
                    id,
                    file,
                    LIMIT.to_string(),
                ];
                let (code, out, _) = run_profile_command(&profile, "python3", &args, None).await?;
                if code == 127 {
                    return Err("SSH 主机需要 Python 3 才能安全预览 AGY 产物".into());
                }
                if code != 0 {
                    return Err(
                        "无法读取远程 AGY 产物，请确认文件存在、不是链接且不超过 15 MiB".into(),
                    );
                }
                BASE64
                    .decode(out.trim())
                    .map_err(|_| "远程 AGY 产物解码失败")?
            }
        };
        Ok((path.to_string_lossy().into_owned(), Some(bytes)))
    }
}

// 从可信主目录逐层 openat，拒绝符号链接、硬链接、设备和管道。
fn read_local(home: &Path, id: &str, file: &str) -> std::io::Result<Vec<u8>> {
    use rustix::fs::{openat, Mode, OFlags};
    use std::{fs::File, io::Read, os::unix::fs::MetadataExt};
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let mut dir = File::open(home)?;
    for part in BRAIN.split('/').chain([id]) {
        dir = openat(&dir, part, flags | OFlags::DIRECTORY, Mode::empty())?.into();
    }
    let reader: File = openat(&dir, file, flags | OFlags::NONBLOCK, Mode::empty())?.into();
    let info = reader.metadata()?;
    if !info.is_file() || info.nlink() != 1 || info.len() > LIMIT as u64 {
        return Err(std::io::Error::other(DENIED));
    }
    let mut data = Vec::new();
    reader.take(LIMIT as u64 + 1).read_to_end(&mut data)?;
    if data.len() > LIMIT {
        return Err(std::io::Error::other(DENIED));
    }
    Ok(data)
}

// 固定脚本，所有路径均由独立 argv 传入。单次 SSH 往返完成无跟随打开和限量读取。
const READ_REMOTE: &str = r#"
import os, sys, stat, base64
home, sid, name, limit = sys.argv[1:]
limit = int(limit)
if home != os.environ.get("HOME"):
    sys.exit(1)
flags = os.O_RDONLY | os.O_NOFOLLOW
d = os.open(home, os.O_RDONLY | os.O_DIRECTORY)
for component in (".gemini", "antigravity-cli", "brain", sid):
    d = os.open(component, flags | os.O_DIRECTORY, dir_fd=d)
fd = os.open(name, flags | os.O_NONBLOCK, dir_fd=d)
info = os.fstat(fd)
if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > limit:
    sys.exit(1)
with os.fdopen(fd, "rb") as f:
    data = f.read(limit + 1)
if len(data) > limit:
    sys.exit(1)
sys.stdout.buffer.write(base64.b64encode(data))
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn only_direct_delivery_files_in_the_environment_home() {
        let id = Uuid::new_v4().to_string();
        let home = Path::new("/home/test");
        let dir = home.join(BRAIN).join(&id);
        for name in ["设计 文档.md", "plan.PDF", "chart.png"] {
            assert_eq!(
                artifact_parts(home, &dir.join(name)),
                Some((id.as_str(), name))
            );
        }
        for invalid in [
            "../other.md",
            ".hidden.md",
            "nested/plan.md",
            "metadata.json",
            "keys.pem",
            "script.sh",
        ] {
            assert!(artifact_parts(home, &dir.join(invalid)).is_none());
        }
        assert!(artifact_parts(home, &home.join(BRAIN).join("shared/notes.md")).is_none());
        assert!(artifact_parts(Path::new("/home/other"), &dir.join("notes.md")).is_none());
        assert!(ensure_safe_preview_path("/", "/home/test/.gemini/config.json").is_err());
    }

    #[test]
    fn read_regular_artifact_but_never_follow_links_or_read_directories() {
        let id = Uuid::new_v4().to_string();
        let home = std::env::temp_dir().join(&id);
        let dir = home.join(BRAIN).join(&id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("plan.md"), "报告").unwrap();
        assert_eq!(
            read_local(&home, &id, "plan.md").unwrap(),
            "报告".as_bytes()
        );
        fs::create_dir(dir.join("dir.md")).unwrap();
        symlink(dir.join("plan.md"), dir.join("link.md")).unwrap();
        let alias = Uuid::new_v4().to_string();
        symlink(&dir, home.join(BRAIN).join(&alias)).unwrap();
        assert!(read_local(&home, &alias, "plan.md").is_err());
        assert!(read_local(&home, &id, "dir.md").is_err());
        assert!(read_local(&home, &id, "link.md").is_err());
        fs::hard_link(dir.join("plan.md"), dir.join("other.md")).unwrap();
        assert!(read_local(&home, &id, "other.md").is_err());
        fs::remove_dir_all(&home).unwrap();
    }
}
