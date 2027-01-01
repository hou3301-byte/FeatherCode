use std::{ffi::{CStr,c_char},sync::{OnceLock,Mutex}};
type Handler=extern "C" fn(i32);
static NATIVE:OnceLock<Handler>=OnceLock::new();
static VALUE:Mutex<String>=Mutex::new(String::new());
static OPEN:Mutex<String>=Mutex::new(String::new());
static LIVE:Mutex<String>=Mutex::new(String::new());
#[no_mangle]
pub extern "C" fn fc_register_push_handler(handler:Handler){
    let _=NATIVE.set(handler);handler(0);
}
#[no_mangle]
pub unsafe extern "C" fn fc_push_changed(text:*const c_char){
    if text.is_null(){return;}
    let value=unsafe{CStr::from_ptr(text)}.to_string_lossy();
    if value.starts_with("open:"){if let Ok(mut v)=OPEN.lock(){*v=value.into_owned();}}
    else if let Some(token)=value.strip_prefix("live:"){if let Ok(mut v)=LIVE.lock(){*v=token.into();}}
    else if let Ok(mut v)=VALUE.lock(){*v=value.into_owned();}
}
#[tauri::command]
pub fn push_control(action:i32)->Result<String,String>{
 let handler=NATIVE.get().ok_or("请更新 iOS 应用")?;
 if action==3{return Ok(std::mem::take(&mut *OPEN.lock().map_err(|_|"通知状态异常")?));}
 if action==4{return Ok(LIVE.lock().map_err(|_|"活动状态异常")?.clone());}
 if action==2 {LIVE.lock().map_err(|_|"活动状态异常")?.clear();}
 let mut v=VALUE.lock().map_err(|_|"推送状态异常")?;
 if action==1||action==2{v.clear();handler(action);}
 Ok(v.clone())
}
