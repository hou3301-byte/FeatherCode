//! APNs is opt-in on both ends. Only an opaque random lookup key accompanies the alert.
use super::*;
use crate::protocol::AppEvent;
use tokio::{io::{AsyncReadExt,AsyncWriteExt},net::UnixStream};
use std::time::Duration;

#[derive(Clone)]
pub(super) struct Activity {token:String,env:String,thread:String,started:i64}

fn notice(event:&AppEvent)->Option<(&str,&'static str)>{
 match event {
  AppEvent::ServerRequest{env_id,..}=>Some((env_id,"attention")),
  AppEvent::Notification{env_id,method,params} if method=="turn/completed"=>{
    let kind=match params.pointer("/turn/status")?.as_str()? {
       "completed"=>"complete","failed"=>"failed",_=>return None
    };
    Some((env_id,kind))
  }
  _=>None
 }
}
async fn send(token:&str,event:&str,destination:&str,started:Option<i64>)->Result<(),()>{
 let path=dirs::home_dir().ok_or(())?.join(".feathercode/apns.sock");
 tokio::time::timeout(Duration::from_secs(10),async {
   let mut stream=UnixStream::connect(path).await.map_err(|_|())?;
   let payload=serde_json::to_vec(&json!({"token":token,"event":event,"destination":destination,"started":started})).map_err(|_|())?;
   stream.write_all(&payload).await.map_err(|_|())?;
   stream.shutdown().await.map_err(|_|())?;
   if stream.read_u8().await.map_err(|_|())?==b'1'{Ok(())}else{Err(())}
 }).await.map_err(|_|())?
}
#[derive(Clone)]
pub(super) struct EncryptedRelay;
pub(super) async fn register(
 relay:Option<axum::Extension<EncryptedRelay>>,
 State(state):State<Arc<GatewaySharedState>>,headers:HeaderMap,Json(body):Json<Value>
)->Response{
 if !state.verify_auth(&headers,None).await{return json_err(StatusCode::UNAUTHORIZED,"请先配对");}
 if relay.is_none(){return json_err(StatusCode::FORBIDDEN,"请使用加密配对");}
 if let Some(id)=body["destination"].as_str(){
    let dest=state.destinations.lock().await.iter().find(|d|d.0==id).cloned();
    if let Some((_,env,thread))=dest{
       if state.store.mobile_allowed(&env,false){
          return json_ok(json!({"env":env,"thread":thread}));
       }
    }
    return json_err(StatusCode::NOT_FOUND,"通知已过期");
 }
 let token=body["token"].as_str().unwrap_or("");
 if !(32..=256).contains(&token.len()) || !token.bytes().all(|c|c.is_ascii_hexdigit()){return json_err(StatusCode::BAD_REQUEST,"设备注册无效");}
 if let Some(live)=body.get("activity"){
    let mut devices=state.devices.write().await;
    let Some(current)=devices.get_mut(token) else{return json_err(StatusCode::CONFLICT,"请启用 iOS 提醒")};
    *current=None;
    if let (Some(key),Some(env),Some(thread),Some(started))=(live["token"].as_str(),live["env"].as_str(),live["thread"].as_str(),live["started"].as_i64()){
       if (32..=256).contains(&key.len()) && key.bytes().all(|c|c.is_ascii_hexdigit()) && state.store.mobile_allowed(env,false){
           *current=Some(Activity{token:key.into(),env:env.into(),thread:thread.into(),started});
       }
    }
    return json_ok(json!({"ok":true}));
 }
 if body["enabled"]==true {
    if !state.store.list_env_profiles().unwrap_or_default().iter().any(|p|!p.options.desktop_only && !p.options.lan_only && p.options.push){
        return json_err(StatusCode::CONFLICT,"请先在 Mac 为至少一个环境启用 iOS 提醒");
    }
    if send(token,"check","",None).await.is_err(){return json_err(StatusCode::SERVICE_UNAVAILABLE,"Mac 未启动 APNs 提供程序");}
    let mut devices=state.devices.write().await;
    if devices.len()>=8 && !devices.contains_key(token){return json_err(StatusCode::CONFLICT,"设备已满，请在 Mac 撤销旧配对");}
    devices.entry(token.into()).or_default();
 }else{state.devices.write().await.remove(token);}
 json_ok(json!({"ok":true}))
}
pub(super) async fn listen(state:Arc<GatewaySharedState>){
 let mut rx=state.manager.subscribe_events();
 loop {
   let ev=match rx.recv().await{Ok(ev)=>ev,Err(broadcast::error::RecvError::Lagged(_))=>continue,Err(_)=>return};
   let Some((env,kind))=notice(&ev) else {continue};
   let tokens=state.devices.read().await.clone();
   if tokens.is_empty(){continue;}
   let Some(profile)=state.store.get_env_profile(env).ok().flatten() else{continue};
   let opts=profile.options;
   if !opts.push || opts.desktop_only || opts.lan_only {continue;}
   let params=match &ev{AppEvent::ServerRequest{params,..}|AppEvent::Notification{params,..}=>params,_=>continue};
   let thread=params["threadId"].as_str().or_else(||params["sessionId"].as_str()).unwrap_or("");
   if !opts.muted_projects.is_empty() && state.manager.notice_path(env,thread).await.is_none_or(|path|opts.muted_projects.contains(&path)){continue;}
   let destination=Uuid::new_v4().to_string();
   if !thread.is_empty(){
      let mut recent=state.destinations.lock().await;
      if recent.len()>=256{recent.pop_front();}
      recent.push_back((destination.clone(),env.into(),thread.into()));
   }
   for (token,live) in tokens{
      if !state.devices.read().await.contains_key(&token) || !state.store.mobile_allowed(env,false){continue;}
      if let Some(activity)=live.filter(|a|a.env==env && a.thread==thread){
          let _=send(&activity.token,kind,"",Some(activity.started)).await;
      }
      if send(&token,kind,&destination,None).await.is_err(){
        state.diagnostics.warn("push",Some(env),"iOS 状态推送未送达，请检查本地 APNs 服务");
      }
   }
 }
}
#[test]
fn push_has_no_message_text(){
 let e=AppEvent::Notification{env_id:"a".into(),method:"turn/completed".into(),params:json!({"turn":{"status":"completed","secret":"private"}})};
 assert_eq!(notice(&e),Some(("a","complete")));
}
