use crate::{codex::EnvironmentManager,commands::AppState,storage::LocalStore};
use chrono::{Datelike,Local,Timelike};
use serde::{Serialize,Deserialize};
use serde_json::json;
use std::sync::Arc;
use tauri::State;
use rusqlite::params;

#[derive(Debug,Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Job {
 pub id:String,pub env_id:String,pub cwd:String,pub prompt:String,
 pub minute:u32, pub weekday:Option<u32>,pub enabled:bool,
 #[serde(default)] pub last:String,
 #[serde(default)] pub result:String,
 #[serde(default)] pub thread_id:Option<String>,
}
impl Job {
 fn due(&self, day:u32,minute:u32,date:&str)->bool{
   self.enabled && self.last!=date && self.minute==minute && self.weekday.is_none_or(|w| w==day)
 }
}
impl LocalStore {
 fn jobs(&self)->Result<Vec<Job>,String>{
    let db=self.conn.lock().map_err(|_|"数据库锁异常")?;
    let mut stmt=db.prepare("SELECT data FROM scheduled_jobs ORDER BY rowid DESC").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
    let mut jobs=Vec::new();
    for row in rows{jobs.push(serde_json::from_str(&row.map_err(|e|e.to_string())?).map_err(|e|e.to_string())?);}
    Ok(jobs)
 }
 // A compare-and-swap claims this local calendar day before any RPC. Never retry a possibly submitted prompt.
 fn change_job(&self,old:&Job,new:Option<&Job>)->Result<bool,String>{
    let db=self.conn.lock().map_err(|_|"数据库锁异常")?;
    let before=serde_json::to_string(old).map_err(|e|e.to_string())?;
    let changed=if let Some(j)=new{
        db.execute("UPDATE scheduled_jobs SET data=?1 WHERE id=?2 AND data=?3",params![serde_json::to_string(j).unwrap(),old.id,before])
    }else{db.execute("DELETE FROM scheduled_jobs WHERE id=?1 AND data=?2",params![old.id,before])};
    changed.map(|n|n==1).map_err(|e|e.to_string())
 }
}
#[tauri::command]
pub fn schedules(state:State<'_,AppState>,action:String,job:Option<Job>)->Result<Vec<Job>,String>{
 let store=&state.store;
 if action=="list"{return store.jobs()}
 let mut j=job.ok_or("缺少任务")?;
 match action.as_str(){
 "create"=>{
    if j.minute>=1440 || j.weekday.is_some_and(|w| !(1..=7).contains(&w)) || j.prompt.trim().is_empty() || j.prompt.len()>32000 {return Err("时间或指令无效".into());}
    if !store.list_projects(&j.env_id)?.iter().any(|p|p.path==j.cwd){return Err("请选择已保存的项目".into());}
    j.id=uuid::Uuid::new_v4().to_string();
    j.last.clear(); j.thread_id=None;j.result.clear();j.enabled=false;
    store.conn.lock().map_err(|_|"数据库锁异常")?.execute("INSERT INTO scheduled_jobs VALUES(?1,?2,?3)",params![j.id,j.env_id,serde_json::to_string(&j).unwrap()]).map_err(|e|e.to_string())?;
 },
 "delete"|"toggle"=>{
    let mut next=j.clone();next.enabled=!j.enabled;
    if !store.change_job(&j,if action=="delete"{None}else{Some(&next)})? {return Err("任务状态已改变，请刷新".into())}
 },
 _=>return Err("不支持的操作".into())}
 store.jobs()
}
async fn submit(m:&Arc<EnvironmentManager>,db:&LocalStore,j:&Job)->Result<String,String>{
 if !db.list_projects(&j.env_id)?.iter().any(|p|p.path==j.cwd) {return Err("项目已移除，已跳过".into());}
 let (profile,_)=m.get_connected_profile(&j.env_id).await.map_err(|_|"环境未连接，已跳过")?;
 if profile.agent_kind==crate::storage::AgentKind::Acp {return Err("通用 ACP 权限未知，已跳过".into());}
 let res=m.start_thread_unified(&j.env_id, Some(j.cwd.clone()),None,json!({"cwd":j.cwd,"approvalPolicy":"on-request","sandbox":"read-only"})).await.map_err(|_|"新建会话失败")?;
 let id=res["thread"]["id"].as_str().ok_or("未返回会话")?.to_string();
 let input=vec![json!({"type":"text","text":j.prompt})];
 let policy = if profile.agent_kind==crate::storage::AgentKind::Codex {"on-request"} else {"default"};
 m.start_turn_unified(&j.env_id,&id,input.clone(),None,json!({"threadId":id,"cwd":j.cwd,"input":input,"approvalPolicy":policy,"sandboxPolicy":{"type":"readOnly"}})).await.map_err(|_|"未确认提交，请检查会话")?;
 Ok(id)
}
pub async fn run(db:Arc<LocalStore>,manager:Arc<EnvironmentManager>){
 loop{
    let now=Local::now();
    let date=now.format("%F").to_string();
    for mut job in db.jobs().unwrap_or_default(){
      if !job.due(now.weekday().number_from_monday(),now.hour()*60+now.minute(),&date){continue;}
      let old=job.clone(); job.last=date.clone();job.result="正在提交，请勿重复操作".into();job.thread_id=None;
      if db.change_job(&old,Some(&job))!=Ok(true){continue;}
      let (store,m)=(db.clone(),manager.clone());
      tokio::spawn(async move{
        let before=job.clone();
        match submit(&m,&store,&job).await{
          Ok(id)=>{job.thread_id=Some(id);job.result="已提交".into();}
          Err(msg)=>job.result=msg,
        }
        let _=store.change_job(&before,Some(&job));
      });
    }
    tokio::time::sleep(std::time::Duration::from_secs(15)).await;
 }
}
#[test]
fn schedule_once_per_matching_day(){
 let mut j=Job{id:"j".into(),env_id:"e".into(),cwd:"/".into(),prompt:"a".into(),minute:480,weekday:Some(1),enabled:true,last:"".into(),result:"".into(),thread_id:None};
 assert!(j.due(1,480,"today")); assert!(!j.due(2,480,"today"));assert!(!j.due(1,481,"today"));
 j.last="today".into();assert!(!j.due(1,480,"today"));j.enabled=false;assert!(!j.due(1,480,"tomorrow"));
}

#[test]
fn only_one_scheduler_can_claim_and_deleting_environment_clears_jobs() {
 let store=LocalStore::open(std::path::Path::new(":memory:")).unwrap();
 let job=Job{id:"one".into(),env_id:"env-local-mac".into(),cwd:"/tmp".into(),prompt:"原文\n".into(),minute:90,weekday:None,enabled:true,last:String::new(),result:String::new(),thread_id:None};
 store.conn.lock().unwrap().execute("INSERT INTO scheduled_jobs VALUES(?1,?2,?3)",params![job.id,job.env_id,serde_json::to_string(&job).unwrap()]).unwrap();
 let mut claimed=store.jobs().unwrap().pop().unwrap();
 assert_eq!(claimed.prompt,job.prompt);
 claimed.last="2027-01-01".into();
 assert!(store.change_job(&job,Some(&claimed)).unwrap());
 assert!(!store.change_job(&job,Some(&claimed)).unwrap());
 store.delete_env_profile(&job.env_id).unwrap();
 assert!(store.jobs().unwrap().is_empty());
}
