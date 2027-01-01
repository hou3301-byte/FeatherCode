use crate::{commands::AppState,security::validate_safe_path,ssh::build_ssh_base_args,storage::{EnvProfile,EnvKind}};
use serde_json::{json,Value};
use std::process::Stdio;
use tauri::State;
use tokio::{io::AsyncWriteExt,process::Command};

fn branch_ok(s:&str)->bool {
 !s.is_empty() && s.len()<=96 && !s.starts_with('-') && s.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with('.') && !p.ends_with(".lock") && !p.contains("..") && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)))
}
async fn git(p:&EnvProfile,cwd:&str,args:&[&str])->Result<String,String>{
 let mut cmd=match p.kind{
   EnvKind::Local=>{let mut c=Command::new("git");c.current_dir(cwd).args(args);c}
   EnvKind::Ssh=>{
     let mut c=Command::new("/usr/bin/ssh");
     c.args(build_ssh_base_args(p.ssh_host.as_deref().ok_or("缺少 SSH 主机")?,p.ssh_user.as_deref(),p.ssh_port,true)?)
      .args(["python3","-I","-c",r#"'import os,json,sys; d,a=json.load(sys.stdin);os.chdir(d);os.execvp("git",["git"]+a)'"#]);
     c
   }
 };
 let mut child=cmd.env("GIT_TERMINAL_PROMPT","0").kill_on_drop(true).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
 if let Some(mut stdin)=child.stdin.take(){
   if p.kind==EnvKind::Ssh {stdin.write_all(&serde_json::to_vec(&(cwd,args)).unwrap()).await.map_err(|e|e.to_string())?;}
 }
 let out=child.wait_with_output().await.map_err(|e|e.to_string())?;
 if !out.status.success(){return Err(crate::security::redact_sensitive(&String::from_utf8_lossy(&out.stderr)).chars().take(600).collect());}
 Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}
#[tauri::command]
pub async fn worktree(state:State<'_,AppState>,env_id:String,cwd:String,branch:String,action:String,expected:Option<String>)->Result<Value,String>{
 let root=validate_safe_path(&cwd).map_err(|e|e.to_string())?;
 if !root.starts_with('/') || !branch_ok(&branch){return Err("需要仓库根目录和有效分支名".into());}
 let (p,_)=state.manager.get_connected_profile(&env_id).await?;
 manage(&state.store,p,root,branch,action,expected).await
}

async fn manage(store:&crate::storage::LocalStore,p:EnvProfile,root:String,branch:String,action:String,expected:Option<String>)->Result<Value,String>{
 let env_id=p.id.clone();
 if git(&p,&root,&["rev-parse","--show-toplevel"]).await?!=root{return Err("请选择 Git 仓库根目录".into());}
 let base=git(&p,&root,&["symbolic-ref","--short","HEAD"]).await?;
 let key=format!("worktree:{}",json!([env_id,root,branch]));
 let path=format!("{}-fc-{}",root,branch.replace('/',"-"));
 let original=git(&p,&root,&["rev-parse","HEAD"]).await?;
 let mut record=store.get_preference(&key)?.and_then(|v| serde_json::from_str::<Value>(&v).ok());
 if action=="create" {
    git(&p,&root,&["worktree","add","-b",&branch,&path,&original]).await?;
    record=Some(json!({"base":base,"path":path}));
    store.set_preference(&key,&record.as_ref().unwrap().to_string())?;
    return Ok(json!({"path":path,"base":base}));
 }
 if !record.is_some_and(|r| r["base"]==base && r["path"]==path) ||
    git(&p,&path,&["symbolic-ref","--short","HEAD"]).await?!=branch ||
    !git(&p,&root,&["worktree","list","--porcelain"]).await?.split("\n\n").any(|s|s.lines().next()==Some(&format!("worktree {path}")) && s.lines().any(|l|l==format!("branch refs/heads/{branch}"))){
    return Err("请选择创建时的原仓库、分支和本应用创建的工作树".into());
 }
 let tip=git(&p,&path,&["rev-parse","HEAD"]).await?;
 let version=format!("{original}:{tip}");
 let changes=git(&p,&path,&["status","--porcelain","--untracked-files=all","--ignored"]).await?;
 if action=="compare"{
   let diff=git(&p,&root,&["diff","--no-ext-diff","--no-textconv","--stat",&original,&tip,"--"]).await?;
   return Ok(json!({"path":path,"base":base,"version":version,"diff":diff,"dirty":!changes.is_empty()}));
 }
 if expected.as_deref()!=Some(&version) || !changes.is_empty(){return Err("提交已变化或有未提交、未跟踪、忽略文件，请检查后重新比较".into());}
 match action.as_str(){
   "merge"=>{
      if !git(&p,&root,&["status","--porcelain"]).await?.is_empty(){return Err("原仓库存在修改，已取消合并".into());}
      git(&p,&root,&["merge","--ff-only",&tip]).await?;
   }
   "remove"=>{
      git(&p,&root,&["merge-base","--is-ancestor",&tip,&original]).await.map_err(|_|"分支尚未合并，保留工作树")?;
      git(&p,&root,&["worktree","remove",&path]).await?;
      store.set_preference(&key,"")?;
      store.delete_project(&env_id,&path)?;
   }
   _=>return Err("未知操作".into())
 }
 Ok(json!({"path":path,"base":base}))
}

#[test]
fn rejects_branch_injection() {
 for b in ["","--help","a:b","a//b","a/.git","@{0}","x;ls","a..b","a.lock"] {assert!(!branch_ok(b));}
 assert!(branch_ok("feature/search_3.2"));
}

#[tokio::test]
async fn worktree_round_trip_requires_review_and_clean_checkout(){
 let dir=std::env::temp_dir().canonicalize().unwrap().join(uuid::Uuid::new_v4().to_string());
 std::fs::create_dir_all(dir.join("project")).unwrap();
 let root=dir.join("project").to_str().unwrap().to_owned();
 let store=crate::storage::LocalStore::open(&dir.join("db")).unwrap();
 let p=store.get_env_profile("env-local-mac").unwrap().unwrap();
 git(&p,&root,&["init","-b","main"]).await.unwrap();
 let commit=["-c","user.name=test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","--allow-empty","-m","test"];
 git(&p,&root,&commit).await.unwrap();
 let run=|op:&str,v:Option<String>|manage(&store,p.clone(),root.clone(),"demo/new".into(),op.to_owned(),v);
 let created=run("create",None).await.unwrap();
 let path=created["path"].as_str().unwrap();
 let file=std::path::Path::new(path).join("untracked");
 std::fs::write(&file,"safe").unwrap();
 let a=run("compare",None).await.unwrap();
 assert_eq!(a["dirty"],true);
 let version=Some(a["version"].as_str().unwrap().to_owned());
 assert!(run("remove",version.clone()).await.is_err());
 assert_eq!(std::fs::read_to_string(&file).unwrap(),"safe");
 git(&p,path,&["add","untracked"]).await.unwrap();
 git(&p,path,&commit).await.unwrap();
 assert!(run("merge",version).await.is_err());
 let get_version=|v:Value|Some(v["version"].as_str().unwrap().to_owned());
 let version=get_version(run("compare",None).await.unwrap());
 assert!(run("remove",version.clone()).await.is_err());
 run("merge",version).await.unwrap();
 assert_eq!(std::fs::read_to_string(dir.join("project/untracked")).unwrap(),"safe");
 run("remove",get_version(run("compare",None).await.unwrap())).await.unwrap();
 assert!(!std::path::Path::new(path).exists());
 std::fs::remove_dir_all(dir).unwrap();
}
