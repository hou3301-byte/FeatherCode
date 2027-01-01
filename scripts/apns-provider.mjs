// Optional, separately operated local APNs provider. Supply a dedicated APNs key
// through the service environment. The desktop process never receives that key.
import { connect } from "node:http2";
import { createPrivateKey, sign } from "node:crypto";
import { createServer } from "node:net";
import { mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
const { APNS_KEY_ID: kid, APNS_TEAM_ID: iss, APNS_TOPIC: topic, APNS_PRIVATE_KEY: pem } = process.env;
if (!kid || !iss || !topic || !pem) throw new Error("需要 APNS_KEY_ID、APNS_TEAM_ID、APNS_TOPIC、APNS_PRIVATE_KEY");
const key = createPrivateKey(pem.replaceAll("\\n", "\n"));
delete process.env.APNS_PRIVATE_KEY;
const endpoint = process.env.APNS_SANDBOX==="1" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
const messages = {attention:"有任务等待你处理", complete:"有任务已完成", failed:"有任务执行失败"};
let issued=0,bearer;
function jwt(){
  const iat=Math.floor(Date.now()/1000);
  if (bearer && iat-issued<3000) return bearer;
  const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
  const encoded=enc({alg:"ES256",kid})+"."+enc({iss,iat});
  bearer=encoded+"."+sign("sha256",Buffer.from(encoded),{key,dsaEncoding:"ieee-p1363"}).toString("base64url");
  issued=iat;
  return bearer;
}
function deliver(token,event,destination,started){
  const live=Number.isSafeInteger(started) && started>0;
  const now=Math.floor(Date.now()/1000);
  const state={phase:event==="attention"?2:event==="failed"?4:3,agent:"FeatherCode",count:1,
     started:Math.floor(started/1000)-978307200,updated:now-978307200};
  const payload=live?{aps:{timestamp:now,event:event==="attention"?"update":"end","content-state":state,
    ...(event==="attention"?{"stale-date":now+300}:{"dismissal-date":now+45})}}:
    {aps:{alert:{title:"FeatherCode",body:messages[event]},sound:"default",category:"FC_TASK"},destination};

  return new Promise(resolve=>{
    const h=connect(endpoint);
    let ok=false;
    const timer=setTimeout(()=>finish(false),8000);
    function finish(result){clearTimeout(timer);h.destroy();resolve(result);}
    h.on("error",()=>finish(false));
    const r=h.request({":method":"POST",":path":"/3/device/"+token,authorization:"bearer "+jwt(),
      "apns-push-type":live?"liveactivity":"alert","apns-topic":live?topic+".push-type.liveactivity":topic,"apns-priority":"10","apns-expiration":"0"});
    r.on("error",()=>finish(false));
    r.on("response",headers=>{ok=headers[":status"]===200;});
    r.on("end",()=>finish(ok));r.resume();
    r.end(JSON.stringify(payload));
  });
}
process.umask(0o077);
const dir=homedir()+"/.feathercode";
mkdirSync(dir,{recursive:true,mode:0o700});
const path=dir+"/apns.sock";
const server=createServer({allowHalfOpen:true},socket=>{
 let raw="";
 socket.setTimeout(12000,()=>socket.destroy());
 socket.on("error",()=>socket.destroy());
 socket.on("data",b=>{raw+=b;if(raw.length>1024)socket.destroy()});
 socket.on("end",async()=>{
  try{
    const {token,event,destination,started}=JSON.parse(raw);
    if(destination && !/^[0-9a-f-]{36}$/.test(destination))return socket.end("0");
    if(!/^[0-9a-f]{32,256}$/i.test(token))return socket.end("0");
    const ok=event==="check" || (Object.hasOwn(messages,event) && await deliver(token,event,destination,started));
    socket.end(ok?"1":"0");
  }catch{socket.end("0")}
 });
});
server.listen(path,()=>chmodSync(path,0o600));
for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>server.close());
