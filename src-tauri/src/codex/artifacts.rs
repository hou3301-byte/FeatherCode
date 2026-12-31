use super::{AgentKind, EnvKind, EnvironmentManager};
use crate::{
    security::validate_safe_path, ssh::run_profile_command, workspace::ensure_safe_preview_path,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::path::{Component, Path};
use uuid::Uuid;

const BRAIN_DIRS: [&str; 2] = [
    ".gemini/antigravity-cli/brain",
    ".gemini/antigravity/brain",
];
const LIMIT: usize = 15 * 1024 * 1024;
const DENIED: &str = "仅允许预览当前项目中已知 AGY 会话生成的普通文档、图片或交付包";

fn normalize_vm_prefix(path: &Path) -> String {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix("/mnt/mac/Users/") {
        return format!("/Users/{}", rest.trim_end_matches('/'));
    }
    s.trim_end_matches('/').to_string()
}

// 仅接受已知 AGY 会话 brain 目录下的非隐藏普通交付文件（允许安全子目录如 docs/、images/），
// 严格拒绝 .gemini 隐藏配置、元数据、符号链接、目录穿越及脚本/密钥文件。
fn artifact_parts<'a>(home: &Path, target: &'a Path) -> Option<(&'static str, &'a str, Vec<String>)> {
    if !home.is_absolute() || !target.is_absolute() {
        return None;
    }
    let mut matched: Option<(&'static str, &Path)> = None;
    for brain in BRAIN_DIRS {
        if let Ok(rel) = target.strip_prefix(home.join(brain)) {
            matched = Some((brain, rel));
            break;
        }
    }
    let (brain, rel) = matched?;
    let mut comps = rel.components();
    let id = match comps.next()? {
        Component::Normal(s) => s.to_str()?,
        _ => return None,
    };
    if Uuid::parse_str(id).ok()?.to_string() != id {
        return None;
    }

    let mut sub_parts: Vec<String> = Vec::new();
    for comp in comps {
        let seg = match comp {
            Component::Normal(s) => s.to_str()?,
            _ => return None,
        };
        if seg.is_empty() || seg.starts_with('.') || seg.contains('\\') || seg.contains('/') {
            return None;
        }
        sub_parts.push(seg.to_string());
    }
    if sub_parts.is_empty() || sub_parts.len() > 6 {
        return None;
    }

    match target.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "md" | "markdown" | "txt" | "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg"
        | "docx" | "xlsx" | "pptx" | "csv" | "json" | "html" | "htm" | "zip" | "tar" | "gz"
        | "tgz" | "yaml" | "yml" | "xml" | "sql" | "log" => Some((brain, id, sub_parts)),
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
        let (profile, home, brain, id, sub_parts) = {
            let guard = rt.lock().await;
            if guard.profile.agent_kind != AgentKind::Agy || guard.state != "connected" {
                return Err(DENIED.into());
            }
            let home = guard.home.as_deref().ok_or(DENIED)?;
            let (brain, id, sub_parts) = artifact_parts(Path::new(home), &path).ok_or(DENIED)?;
            let cwd = self
                .store
                .thread_project(env, id)?
                .or_else(|| guard.agy_session_cwds.get(id).cloned())
                .ok_or(DENIED)?;
            if normalize_vm_prefix(Path::new(&cwd)) != normalize_vm_prefix(Path::new(&root)) {
                return Err(DENIED.into());
            }
            (
                guard.profile.clone(),
                home.to_owned(),
                brain,
                id.to_owned(),
                sub_parts,
            )
        };
        let bytes = match profile.kind {
            EnvKind::Local => {
                tokio::task::spawn_blocking(move || {
                    read_local(Path::new(&home), brain, &id, &sub_parts)
                })
                .await
                .map_err(|_| "读取 AGY 产物失败")?
                .map_err(|_| "无法读取 AGY 产物，请确认文件存在、不是链接且不超过 15 MiB")?
            }
            EnvKind::Ssh => {
                let mut args = vec![
                    "-I".into(),
                    "-S".into(),
                    "-c".into(),
                    READ_REMOTE.into(),
                    home,
                    brain.to_string(),
                    id,
                    LIMIT.to_string(),
                ];
                args.extend(sub_parts);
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
fn read_local(home: &Path, brain: &str, id: &str, sub_parts: &[String]) -> std::io::Result<Vec<u8>> {
    use rustix::fs::{openat, Mode, OFlags};
    use std::{fs::File, io::Read, os::unix::fs::MetadataExt};
    let (file, parent_dirs) = sub_parts
        .split_last()
        .ok_or_else(|| std::io::Error::other(DENIED))?;
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let mut dir = File::open(home)?;
    for part in brain
        .split('/')
        .chain([id])
        .chain(parent_dirs.iter().map(String::as_str))
    {
        dir = openat(&dir, part, flags | OFlags::DIRECTORY, Mode::empty())?.into();
    }
    let reader: File = openat(&dir, file.as_str(), flags | OFlags::NONBLOCK, Mode::empty())?.into();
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

// 固定脚本，所有路径段均由独立 argv 传入。单次 SSH 往返完成逐层无跟随打开和限量读取。
const READ_REMOTE: &str = r#"
import os, sys, stat, base64
home, brain, sid, limit_s = sys.argv[1:5]
sub_parts = sys.argv[5:]
limit = int(limit_s)
if home != os.environ.get("HOME") or not sub_parts:
    sys.exit(1)
flags = os.O_RDONLY | os.O_NOFOLLOW
d = os.open(home, os.O_RDONLY | os.O_DIRECTORY)
for component in brain.split("/") + [sid] + sub_parts[:-1]:
    d = os.open(component, flags | os.O_DIRECTORY, dir_fd=d)
fd = os.open(sub_parts[-1], flags | os.O_NONBLOCK, dir_fd=d)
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
        let dir = home.join(BRAIN_DIRS[0]).join(&id);
        for name in ["设计 文档.md", "plan.PDF", "chart.png", "docs/研发自测指南.md", "bundle.zip"] {
            assert!(
                artifact_parts(home, &dir.join(name)).is_some(),
                "expected allowed artifact: {}",
                name
            );
        }
        // 同时兼容 .gemini/antigravity/brain/<uuid>/
        assert!(artifact_parts(home, &home.join(BRAIN_DIRS[1]).join(&id).join("images/a.png")).is_some());
        for invalid in [
            "../other.md",
            ".hidden.md",
            "docs/.secret.md",
            "keys.pem",
            "script.sh",
        ] {
            assert!(
                artifact_parts(home, &dir.join(invalid)).is_none(),
                "expected denied artifact: {}",
                invalid
            );
        }
        assert!(artifact_parts(home, &home.join(BRAIN_DIRS[0]).join("shared/notes.md")).is_none());
        assert!(artifact_parts(Path::new("/home/other"), &dir.join("notes.md")).is_none());
        assert!(ensure_safe_preview_path("/", "/home/test/.gemini/config.json").is_err());
    }

    #[test]
    fn read_regular_artifact_but_never_follow_links_or_read_directories() {
        let id = Uuid::new_v4().to_string();
        let home = std::env::temp_dir().join(&id);
        let dir = home.join(BRAIN_DIRS[0]).join(&id);
        fs::create_dir_all(dir.join("images")).unwrap();
        fs::write(dir.join("plan.md"), "报告").unwrap();
        fs::write(dir.join("images/ui.png"), b"PNG").unwrap();
        assert_eq!(
            read_local(&home, BRAIN_DIRS[0], &id, &["plan.md".into()]).unwrap(),
            "报告".as_bytes()
        );
        assert_eq!(
            read_local(&home, BRAIN_DIRS[0], &id, &["images".into(), "ui.png".into()]).unwrap(),
            b"PNG"
        );
        fs::create_dir(dir.join("dir.md")).unwrap();
        symlink(dir.join("plan.md"), dir.join("link.md")).unwrap();
        let alias = Uuid::new_v4().to_string();
        symlink(&dir, home.join(BRAIN_DIRS[0]).join(&alias)).unwrap();
        assert!(read_local(&home, BRAIN_DIRS[0], &alias, &["plan.md".into()]).is_err());
        assert!(read_local(&home, BRAIN_DIRS[0], &id, &["dir.md".into()]).is_err());
        assert!(read_local(&home, BRAIN_DIRS[0], &id, &["link.md".into()]).is_err());
        fs::hard_link(dir.join("plan.md"), dir.join("other.md")).unwrap();
        assert!(read_local(&home, BRAIN_DIRS[0], &id, &["other.md".into()]).is_err());
        fs::remove_dir_all(&home).unwrap();
    }
}
