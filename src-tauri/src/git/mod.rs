use crate::codex::EnvironmentManager;
use crate::security::validate_safe_path;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStatus {
    pub path: String,
    pub index_status: String,
    pub worktree_status: String,
    pub status_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeInfo {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorkspaceSnapshot {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub branches: Vec<String>,
    pub worktrees: Vec<GitWorktreeInfo>,
    pub files: Vec<GitFileStatus>,
    pub unified_diff: String,
}

/// 通过统一受控命令执行只读 Git 命令（Codex 走官方 command/exec，AGY 走安全本地/SSH argv）
async fn run_readonly_git(
    manager: &EnvironmentManager,
    env_id: &str,
    cwd: &str,
    args: &[&str],
) -> Result<(i32, String, String), String> {
    let safe_cwd = validate_safe_path(cwd).map_err(|e| e.to_string())?;
    let mut argv = vec!["git".to_string()];
    argv.extend(args.iter().map(|s| s.to_string()));
    let res = manager.exec_command_unified(env_id, &safe_cwd, argv).await?;

    let exit_code = res.get("exitCode").and_then(|v| v.as_i64()).unwrap_or(-1) as i32;
    let stdout = res
        .get("stdout")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let stderr = res
        .get("stderr")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok((exit_code, stdout, stderr))
}

pub async fn inspect_git_workspace(
    manager: &EnvironmentManager,
    env_id: &str,
    cwd: &str,
) -> Result<GitWorkspaceSnapshot, String> {
    let (code, branch_out, _) =
        run_readonly_git(manager, env_id, cwd, &["rev-parse", "--abbrev-ref", "HEAD"]).await?;
    if code != 0 {
        return Ok(GitWorkspaceSnapshot {
            is_git_repo: false,
            branch: None,
            branches: Vec::new(),
            worktrees: Vec::new(),
            files: Vec::new(),
            unified_diff: String::new(),
        });
    }

    let branch = Some(branch_out.trim().to_string());

    let (_, status_out, _) =
        run_readonly_git(manager, env_id, cwd, &["status", "--porcelain=v1", "-uall"]).await?;
    let files = parse_porcelain_status(&status_out);

    let (_, branches_out, _) = run_readonly_git(
        manager,
        env_id,
        cwd,
        &["branch", "--format=%(refname:short)"],
    )
    .await?;
    let branches = branches_out
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();

    let (_, wt_out, _) =
        run_readonly_git(manager, env_id, cwd, &["worktree", "list", "--porcelain"]).await?;
    let worktrees = parse_worktrees(&wt_out);

    let (_, diff_out, _) =
        run_readonly_git(manager, env_id, cwd, &["diff", "HEAD"]).await?;

    Ok(GitWorkspaceSnapshot {
        is_git_repo: true,
        branch,
        branches,
        worktrees,
        files,
        unified_diff: diff_out,
    })
}

pub async fn get_file_git_diff(
    manager: &EnvironmentManager,
    env_id: &str,
    cwd: &str,
    rel_path: &str,
    ignore_whitespace: bool,
) -> Result<String, String> {
    let safe_rel = validate_safe_path(rel_path).map_err(|e| e.to_string())?;
    let mut args = vec!["diff"];
    if ignore_whitespace {
        args.push("-w");
    }
    args.push("HEAD");
    args.push("--");
    args.push(&safe_rel);
    let (_, stdout, _) = run_readonly_git(manager, env_id, cwd, &args).await?;
    Ok(stdout)
}

pub fn parse_porcelain_status(output: &str) -> Vec<GitFileStatus> {
    let mut list = Vec::new();
    for line in output.lines() {
        if line.len() < 4 {
            continue;
        }
        let x = &line[0..1];
        let y = &line[1..2];
        let path = line[3..].trim().to_string();
        let status_label = match (x, y) {
            ("?", "?") => "新增",
            ("A", _) => "新增",
            ("D", _) | (_, "D") => "删除",
            ("R", _) => "重命名",
            _ => "修改",
        }
        .to_string();
        list.push(GitFileStatus {
            path,
            index_status: x.to_string(),
            worktree_status: y.to_string(),
            status_label,
        });
    }
    list
}

pub fn parse_worktrees(output: &str) -> Vec<GitWorktreeInfo> {
    let mut items = Vec::new();
    let mut cur_path: Option<String> = None;
    let mut cur_head = String::new();
    let mut cur_branch: Option<String> = None;

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if let Some(p) = cur_path.take() {
                items.push(GitWorktreeInfo {
                    path: p,
                    head: std::mem::take(&mut cur_head),
                    branch: cur_branch.take(),
                });
            }
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("worktree ") {
            cur_path = Some(rest.to_string());
        } else if let Some(rest) = trimmed.strip_prefix("HEAD ") {
            cur_head = rest.chars().take(8).collect();
        } else if let Some(rest) = trimmed.strip_prefix("branch ") {
            cur_branch = Some(
                rest.strip_prefix("refs/heads/")
                    .unwrap_or(rest)
                    .to_string(),
            );
        }
    }
    if let Some(p) = cur_path.take() {
        items.push(GitWorktreeInfo {
            path: p,
            head: cur_head,
            branch: cur_branch,
        });
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_porcelain() {
        let out = " M src/main.rs\n?? notes.md\nD  old.txt\n";
        let files = parse_porcelain_status(out);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].status_label, "修改");
        assert_eq!(files[1].status_label, "新增");
        assert_eq!(files[2].status_label, "删除");
    }
}
