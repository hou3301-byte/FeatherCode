import {useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {useAppStore} from "@/stores/useAppStore";
interface Comparison {path:string;base:string;version:string;dirty:boolean;diff:string}
export function Worktrees({envId,cwd}:{envId:string;cwd:string}){
 const [branch,setBranch]=useState("");
 const [preview,setPreview]=useState<Comparison>();
 const [action,setAction]=useState("");
 const [busy,setBusy]=useState(false);
 const [msg,setMsg]=useState("");
 const store=useAppStore();
 async function submit(op:string){
   setBusy(true);setMsg("");setAction("");
   try{
     const res=await invoke<Comparison>("worktree",{envId,cwd,action:op,branch,expected:preview?.version});
     if(op==="compare"){setPreview(res);return;}
     setPreview(undefined);
     if(op==="create"){
        await store.addProject(envId,res.path);
        if(useAppStore.getState().activeEnvId===envId)store.beginNewThread(envId,res.path);
     }else if(op==="remove"){
        await store.removeProject(envId,res.path);
     }
     setMsg(op==="merge"?"原分支已快进":op==="remove"?"工作树已移除，分支保留":"已切换到新工作树");
     void store.refreshGitWorkspace(envId,cwd);
   }catch(e){setMsg(String(e)||"操作未完成，请检查 Git 状态")}
   finally{setBusy(false)}
 }
 return <details className="rounded-xl bg-surface p-3">
 <summary className="cursor-pointer font-medium">独立 Worktree · 并行开发</summary>
 <div className="mt-3 grid gap-2">
 <p className="text-subtle">从当前 HEAD 创建同级目录并开始新会话。输入已创建的分支名可比较、合并或清理。</p>
 <input aria-label="Worktree 分支名" disabled={busy} className="fc-field" placeholder="feature/search" value={branch} onChange={e=>{setBranch(e.target.value);setPreview(undefined);setAction("");setMsg("")}}/>
 <div className="flex flex-wrap gap-2">{["create","compare",...(preview&&!preview.dirty?["merge","remove"]:[])].map((op,i)=><button key={op} disabled={!branch||busy} className="fc-action" onClick={()=>op==="compare"?void submit(op):setAction(op)}>{["新建","比较","快进合并","清理工作树"][i]}</button>)}</div>
 {preview&&<><div className="break-all">{preview.base} → {branch} · {preview.dirty?"存在未提交、未跟踪或忽略文件":"工作树干净"}</div><pre className="max-h-48 overflow-auto">{preview.diff||"已提交内容无差异"}</pre></>}
 {action&&<div className="space-y-2"><p className="break-all">{action==="create"?"确认创建 "+cwd+"-fc-"+branch.replaceAll("/","-")+"？":action==="merge"?"将原分支 "+preview?.base+" 快进到 "+branch+"？":"仅移除已合并的干净目录 "+preview?.path+"，保留分支。请先结束所有使用此目录的任务。"}</p><button className="fc-action" onClick={()=>void submit(action)}>确认</button> <button onClick={()=>setAction("")}>取消</button></div>}
 {msg&&<p role="status" className="break-all">{msg}</p>}
 </div></details>
}
