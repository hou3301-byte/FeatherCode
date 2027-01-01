import * as Dialog from "@radix-ui/react-dialog";
import {useState,useEffect,useRef,type ReactNode} from "react";
import {CheckCheck, ChevronRight, Columns3, Gauge, Inbox, Layers, RefreshCw, Clock3, X} from "lucide-react";
import {AgentIcon} from "@/components/AgentIcon";
import {ApprovalBanner} from "@/features/approvals/ApprovalBanner";
import {deriveThreadTitle} from "@/i18n/zhCN";
import type {EnvProfile,PendingServerRequest,RateLimitsPayload,ThreadSummary,TurnRecord,TurnPlanStep} from "@/types/codex";

export interface Source{
 profile:EnvProfile; state:string; threads:ThreadSummary[]; requests:PendingServerRequest[];
 limits?:RateLimitsPayload|null;
 latest?:(id:string)=>TurnRecord|undefined;
 plan?:(id:string)=>TurnPlanStep[]|undefined;
 unread?:(id:string)=>boolean;
}
const headings=["需要你处理","执行中","失败","已完成未读"];
function ms(t:number){return t>1e12?t:t*1000;}
export function taskRows(s:Source){
 const rows:Array<{group:number;id:string;title:string;project:string;time:number;req?:PendingServerRequest;turn?:TurnRecord;source:Source}>=[];
 const add=(group:number,id:string,t?:ThreadSummary,req?:PendingServerRequest)=>{
  const turn=s.latest?.(id)??t?.turns?.at(-1);
  rows.push({source:s,group,id,title:t?deriveThreadTitle(t.name,t.preview):req?.method??"任务",project:t?.cwd??"",time:req?.receivedAt??ms(t?.updatedAt??0),turn,req});
 };
 const pending=new Set<string>();
 for(const req of s.requests){
   const id=String(req.threadId??req.params.threadId??req.params.sessionId??"");
   pending.add(id);
   add(0,id,s.threads.find(t=>t.id===id),req);
 }
 for(const t of s.threads){
    if(t.archived||pending.has(t.id))continue;
    const turn=s.latest?.(t.id)??t.turns?.at(-1);
    const status=typeof t.status==="string"?t.status:t.status?.type;
    if(status==="active" || turn?.status==="inProgress")add(1,t.id,t);
    else if(turn?.status==="failed"||status==="failed"||status==="systemError")add(2,t.id,t);
    else if(s.unread?.(t.id))add(3,t.id,t);
 }
 return rows;
}
export function Quota({source:s,now}:{source:Source;now:number}){
 const main=s.limits?.rateLimits;
 const buckets=Object.values(s.limits?.rateLimitsByLimitId??{}).filter(b=>b && (!main||b.limitId!==main.limitId));
 const windows=[main,...buckets].flatMap(b=>[b?.primary,b?.secondary].flatMap((w,i)=>{
  if(!w || !Number.isFinite(w.usedPercent))return [];
  const minutes=w.windowDurationMins;
  const label=minutes===10080?"每周":minutes && minutes%60===0?(minutes/60+" 小时"):minutes?minutes+" 分钟":i?"次窗口":"主窗口";
  return [{label:[b?.limitName,label].filter(Boolean).join(" · "),remaining:Math.max(0,Math.min(100,100-w.usedPercent)),reset:w.resetsAt?Math.ceil((ms(w.resetsAt)-now)/60000):null}];
 }));
 return <section className="border-b border-border py-4">
  <div className="flex items-center gap-2"><AgentIcon kind={s.profile.agentKind} className="size-4"/><strong>{s.profile.name}</strong><span className="ml-auto text-xs text-subtle">{s.state==="connected"?main?.planType:"未连接 · 旧快照"}</span></div>
  {!windows.length && <div className="mt-2 text-xs text-subtle">暂无额度数据</div>}
  {windows.map(({label,remaining,reset},i)=><div key={i} className="mt-3">
  <div className="flex items-center gap-2 text-xs"><span className="flex-1 truncate">{label}</span><span className="text-subtle">{reset==null?"":reset<=0?"等待刷新":(reset>=60?Math.floor(reset/60)+" 小时 ":"")+reset%60+" 分钟后重置"}</span><strong className={remaining<=15?"text-warning":"text-foreground"}>剩余 {Math.round(remaining)}%</strong></div>
  <div className="mt-1.5 h-1 rounded-full bg-surface-hover"><div className={"h-full rounded-full "+(remaining<=15?"bg-warning":"bg-accent")} style={{width:remaining+"%"}}/></div>
  </div>)}
 </section>
}
export function Overview({sources,onSelect,onRespond,onRefresh,onOpen,board,squad,schedule,extra,open,onChange}:{
 sources:Source[];onSelect:(env:string,id:string)=>void;
 onRespond:(req:PendingServerRequest,result:unknown)=>Promise<void>;
 onRefresh:()=>Promise<void>;onOpen?:()=>void;extra?:ReactNode;board?:ReactNode;squad?:ReactNode;schedule?:ReactNode;open:boolean;onChange:(value:boolean)=>void;
}){
 const [tab,setTab]=useState(0);
 const [now,tick]=useState(Date.now);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [scope,setScope]=useState("");
 useEffect(()=>{if(!open)return;const t=setInterval(()=>tick(Date.now()),10000);return()=>clearInterval(t)},[open]);
 const loadOnOpen=useRef(onOpen);
 useEffect(()=>{loadOnOpen.current=onOpen},[onOpen]);
 useEffect(()=>{if(open){setTab(0);setError("");setScope("");tick(Date.now());loadOnOpen.current?.()}},[open]);
 const count=sources.reduce((n,s)=>n+s.requests.length,0);
 const filtered=sources.filter(s=>!scope||s.profile.id===scope);
 const rows=open?filtered.flatMap(taskRows).sort((a,b)=>b.time-a.time):[];
 const tabDefs = [
   { id: "tasks", label: "任务", Icon: Inbox },
   ...(board ? [{ id: "board", label: "看板", Icon: Columns3 }] : []),
   ...(squad ? [{ id: "squad", label: "小队", Icon: Layers }] : []),
   { id: "quota", label: "额度", Icon: Gauge },
   ...(schedule ? [{ id: "schedule", label: "定时", Icon: Clock3 }] : []),
 ];
 const activeTabId = tabDefs[tab]?.id ?? "tasks";
 return <Dialog.Root open={open} onOpenChange={onChange}>
 <Dialog.Trigger title="任务中心" aria-label={"任务中心 · "+count+" 待处理"} className="relative flex size-9 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-hover hover:text-foreground"><Inbox size={19}/>{count>0&&<span className="absolute -right-0.5 top-0 rounded-full bg-accent px-1 text-[10px] text-accent-fg">{count}</span>}</Dialog.Trigger>
 <Dialog.Portal><Dialog.Overlay className="fc-scrim-in fixed inset-0 z-[120] bg-black/30 backdrop-blur-[2px]"/>
 <Dialog.Content aria-describedby={undefined} className="fc-sheet-up fixed inset-x-0 bottom-0 z-[121] mx-auto flex h-[88dvh] max-h-[820px] max-w-xl flex-col overflow-hidden rounded-t-3xl border border-border bg-background text-[13px] text-foreground shadow-2xl sm:top-[8vh] sm:h-[80vh] sm:rounded-2xl">
 <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border-strong/80 sm:hidden" />
 <div className="flex items-center gap-2 px-5 pt-3 pb-3 sm:pt-5 sm:pb-4"><Dialog.Title className="mr-auto text-lg font-semibold">任务中心</Dialog.Title>
 {(activeTabId==="tasks"||activeTabId==="quota")&&<select aria-label="筛选环境" className="max-w-[46%] truncate rounded-lg bg-surface px-2 py-1.5 text-xs" value={scope} onChange={e=>setScope(e.target.value)}><option value="">全部环境</option>{sources.map(s=><option key={s.profile.id} value={s.profile.id}>{s.profile.name}</option>)}</select>}
 <button title="刷新已连接环境" disabled={busy} className="p-1.5" onClick={async()=>{setBusy(true);setError("");try{await onRefresh();tick(Date.now())}catch(e){setError(String(e))}finally{setBusy(false)}}}><RefreshCw size={15} className={busy?"animate-spin":""}/></button>
 <Dialog.Close aria-label="关闭任务中心" className="p-1.5"><X size={17}/></Dialog.Close></div>
 <div className="flex gap-5 overflow-x-auto border-b border-border px-5">
 {tabDefs.map(({id,label,Icon},i)=><button key={id} onClick={()=>setTab(i)} aria-pressed={tab===i} className={"flex shrink-0 items-center gap-1.5 border-b-2 pb-3 "+(tab===i?"border-accent font-semibold text-foreground":"border-transparent text-muted")}><Icon size={14}/>{label}</button>)}
 </div>
 <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-10">
 {extra}
 {error&&<p role="alert" className="mt-2 text-danger">{error}</p>}
 {activeTabId==="tasks"&&<>
 {!rows.length&&<div className="flex h-full flex-col items-center justify-center gap-3 text-muted"><CheckCheck size={30} strokeWidth={1.25}/><span>暂无待处理的任务</span></div>}
 {headings.map((label,i)=>{
 const group=rows.filter(r=>r.group===i);if(!group.length)return null;
 return <section key={i}>
 <h3 className={"pt-5 pb-1 text-xs font-semibold "+(["text-warning","text-accent","text-danger","text-muted"][i])}>{label} · {group.length}</h3>
 {group.map(({source:s,title,project,turn,req,id})=>{
 const p=s.profile;const steps=s.plan?.(id)??turn?.plan?.steps??[];
 return <div key={JSON.stringify([p.id,id,req?.id])} className="border-b border-border/70">
 <button disabled={!id || s.state!=="connected"} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-surface-hover" onClick={()=>{onChange(false);onSelect(p.id,id)}}>
 <AgentIcon kind={p.agentKind} className="size-4 shrink-0 text-muted"/>
 <div className="min-w-0 flex-1"><div className="truncate font-medium">{title}</div><div className="mt-1 truncate text-xs text-subtle" title={project}>{p.name} · {project.split("/").pop()||p.sshHost||"本机"}{s.state!=="connected"?" · 等待连接":""}</div>
 {i===1&&steps.length>0&&<div className="mt-1 truncate text-xs text-muted">{steps.filter(t=>t.status==="completed").length}/{steps.length} {steps.find(t=>t.status==="inProgress")?.step}</div>}
 </div>
 {i===1&&turn?.startedAt&&<span className="text-xs text-muted">{Math.max(0,Math.floor((now-ms(turn.startedAt))/60000))} 分钟</span>}
 <ChevronRight size={14} className="text-subtle"/></button>
 {req&&s.state==="connected"&&<ApprovalBanner requests={[req]} onRespond={async(r,d)=>{try{await onRespond(r,d)}catch(e){setError(String(e))}}}/>}
 </div>})}
 </section>})}</>}
 {activeTabId==="board"&&board}
 {activeTabId==="squad"&&squad}
 {activeTabId==="quota"&&filtered.map(s=><Quota key={s.profile.id} source={s} now={now}/>)}
 {activeTabId==="schedule"&&schedule}
 </div></Dialog.Content></Dialog.Portal></Dialog.Root>
}
