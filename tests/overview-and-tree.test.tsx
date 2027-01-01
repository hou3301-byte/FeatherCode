import {afterEach,describe,expect,it,vi} from "vitest";
import {act, fireEvent, render,screen,waitFor,cleanup} from "@testing-library/react";
import {useWorkspaceTree,treeTarget} from "@/features/diff/useWorkspaceTree";
import {Overview,taskRows,type Source} from "@/features/overview/Overview";
import {codexService} from "@/services/codexService";
import type {EnvProfile,ThreadSummary} from "@/types/codex";
vi.mock("@/services/codexService",()=>({isTauriRuntime:()=>true,codexService:{workspaceReadDir:vi.fn()}}));
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.useRealTimers();});
const read=vi.mocked(codexService.workspaceReadDir);
const listing=(name:string,dir=false)=>({entries:[{fileName:name,isDirectory:dir,isFile:!dir}]});
const preview={path:"/p/src/lib/foo.ts"};
function Tree({env="a",file=preview,visible=true}:{env?:string;file?:{path:string};visible?:boolean}){
 const t=useWorkspaceTree(env,"/p",visible,file,"");
 return <>{Object.entries(t.dirEntries).map(([path,files])=><section key={path}>{files.map(f=>
 <button key={f.path} ref={t.target?.full===f.path?t.scrollTarget:undefined} aria-current={t.target?.full===f.path} onClick={()=>t.toggleDir(f.path)}>{f.name}</button>)}</section>)}</>
}
describe("文件树跟随预览",()=>{
 it("相对路径与目录边界",()=>{
 expect(treeTarget("/p/","./a/b/../f").full).toBe("/p/a/f");
 expect(treeTarget("/p","/p2/f").parents).toEqual([]);
 expect(treeTarget("/p","../outside").parents).toEqual([]);
 });
 it("自动展开所有父目录，滚动一次；刷新后新增、删除可见且不再抢滚动",async()=>{
   const scroll=vi.fn();HTMLElement.prototype.scrollIntoView=scroll;
   let leaf="foo.ts";
   read.mockImplementation(async(_e,_r,path)=>path==="/p"?listing("src",true):path==="/p/src"?listing("lib",true):listing(leaf));
   render(<Tree/>);
   expect(await screen.findByText("foo.ts")).toHaveAttribute("aria-current","true");
   expect(scroll).toHaveBeenCalledTimes(1);
   leaf="new.ts";fireEvent.focus(window);
   expect(await screen.findByText("new.ts")).toBeVisible();
   expect(screen.queryByText("foo.ts")).toBeNull();
   expect(scroll).toHaveBeenCalledTimes(1);
 });
 it("已展开的目录被删除后清理其子树",async()=>{
   let removed=false;
   read.mockImplementation(async(_e,_r,path)=>{
     if(removed&&path!=="/p")throw Error("removed");
     return path==="/p"?(removed?listing("other.ts"):listing("src",true)):path==="/p/src"?listing("lib",true):listing("foo.ts");
   });
   render(<Tree/>);
   await screen.findByText("foo.ts");
   removed=true;fireEvent.focus(window);
   await screen.findByText("other.ts");
   expect(screen.queryByText("foo.ts")).toBeNull();
   expect(screen.queryByText("src")).toBeNull();
 });
 it("切换主机使旧目录请求失效，关闭文件页后不轮询",async()=>{
   let release:()=>void=()=>{};
   const delayed=new Promise<void>(resolve=>{release=resolve});
   read.mockImplementation(async(env)=>{if(env==="a")await delayed;return listing(env+".js")});
   const view=render(<Tree/>);view.rerender(<Tree env="b"/>);
   await screen.findAllByText("b.js");await act(async()=>release());
   expect(screen.queryByText("a.js")).toBeNull();
   view.rerender(<Tree env="b" visible={false}/>);read.mockClear();
   fireEvent.focus(window);expect(read).not.toHaveBeenCalled();
 });
});
function source(id:string):Source{
 return {profile:{id,name:id,agentKind:"codex"} as EnvProfile,state:"connected",
 threads:[{id:"same",cwd:"/p",preview:"任务 "+id,status:"active",updatedAt:1} as ThreadSummary],
 requests:[{id:"1",rawId:1,envId:id,method:"session/request_permission",params:{sessionId:"same",options:[{optionId:"deny",name:"拒绝",kind:"reject_once"}]},receivedAt:1}],
 limits:{rateLimits:{limitId:"A",limitName:"测试",primary:{usedPercent:87,windowDurationMins:300,resetsAt:null},secondary:null}}};
}
describe("任务中心",()=>{
 it("同会话等待优先，历史失败和未读不混淆",()=>{
 const a=source("a");expect(taskRows(a).map(t=>t.group)).toEqual([0]);
 a.requests=[];expect(taskRows(a)[0].group).toBe(1);
 a.threads[0].status="idle";a.unread=()=>true;expect(taskRows(a)[0].group).toBe(3);
 a.latest=()=>({id:"t",status:"failed",items:[]});expect(taskRows(a)[0].group).toBe(2);
 });
 it("不同环境中的同一请求 ID 可独立操作，额度以真实窗口展示",async()=>{
 const respond=vi.fn().mockResolvedValue(undefined);
 render(<Overview sources={[source("a"),source("b")]} onChange={()=>{}} onSelect={()=>{}} onRespond={respond} onRefresh={async()=>{}} open/>);
 const buttons=await screen.findAllByText("拒绝");
 fireEvent.click(buttons[1]);
 await waitFor(()=>expect(respond).toHaveBeenCalledWith(expect.objectContaining({envId:"b"}),{outcome:{outcome:"selected",optionId:"deny"}}));
 fireEvent.click(screen.getByText("额度"));
 expect(screen.getAllByText("剩余 13%")).toHaveLength(2);
 });
});
