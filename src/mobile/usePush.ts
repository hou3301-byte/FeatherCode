import {useState,useEffect,useRef} from "react";
import {invoke} from "@tauri-apps/api/core";
import {companionApi,isStandaloneMobileApp} from "./api";

const control=(action:number)=>invoke<string>("push_control",{action});
function preference(){
 const gw=companionApi.getGateway();
 return "fc.push."+(gw?.relayRoomId??"");
}
async function register(enabled:boolean){
 const gw=companionApi.getGateway();
 if(!gw?.relayRoomId || !companionApi.isRelayMode())throw new Error("请使用加密扫码配对");
 let token=await control(0);
 if(enabled && (!token || token==="error")){
   await control(1);
   for(let i=0;i<40;i++){
     await new Promise(r=>setTimeout(r,250));
     token=await control(0);if(token)break;
   }
 }
 if(gw!==companionApi.getGateway())return;
 if(token && token!=="error") await companionApi.pushDevice(token,enabled);
 else if(enabled)throw new Error("请检查 iOS 通知权限和推送签名");
 if(!enabled)await control(2);
}
export async function releasePush(){
 if(!isStandaloneMobileApp()||localStorage.getItem(preference())!=="1")return;
 localStorage.removeItem(preference());
 await register(false).catch(()=>control(2).catch(()=>{}));
}
export function usePush(online:boolean,open:(env?:string,id?:string)=>void,target:{env:string;thread:string;started:number}|null){
 const available=online&&isStandaloneMobileApp()&&companionApi.isRelayMode();
 const onOpen=useRef(open);
 useEffect(()=>{onOpen.current=open},[open]);
 const [enabled,setEnabled]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 useEffect(()=>{
    if(!available)return;
    const gateway=companionApi.getGateway();
    const check=()=>{if(!document.hidden)void control(3).then(async v=>{
      if(!v.startsWith("open:"))return;
      const dest=await companionApi.pushDestination(v.slice(5)).catch(()=>null);
      if(gateway===companionApi.getGateway())onOpen.current(dest?.env,dest?.thread);
    }).catch(()=>{})};
    check();
    const timer=setInterval(check,3000);
    document.addEventListener("visibilitychange",check);
    const active=localStorage.getItem(preference())==="1";
    setEnabled(active);
    if(active)void register(true).catch(e=>setError(String(e)));
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check)};
 },[available]);
 const env=target?.env,thread=target?.thread,started=target?.started;
 useEffect(()=>{
    if(!available||!enabled)return;
    let sent:string|undefined,stale=false;
    const sync=async()=>{
      const token=await control(0);
      const key=env&&thread?await control(4):"";
      if(!token||token==="error"||key===sent||stale)return;
      await companionApi.pushActivity(token,key?{token:key,env,thread,started}:null);
      sent=key;
    };
    const check=()=>{if(!document.hidden)void sync().catch(()=>{})};
    check();
    const id=setInterval(check,3000);
    return ()=>{stale=true;clearInterval(id)};
 },[available,enabled,env,thread,started]);
 return {available,busy,enabled,error,toggle:async()=>{
    setBusy(true);setError("");
    try{await register(!enabled);localStorage.setItem(preference(),enabled?"0":"1");setEnabled(!enabled)}
    catch(e){setError(String(e))}
    finally{setBusy(false)}
 }};
}
