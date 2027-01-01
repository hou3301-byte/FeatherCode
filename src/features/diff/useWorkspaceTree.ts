import { useCallback, useEffect, useRef, useState } from "react";
import { codexService, isTauriRuntime } from "@/services/codexService";

interface Node {name:string;path:string;isDirectory:boolean}
export function treeTarget(root:string,path:string){
 const base=root.replace(/\/+$/,"");
 const pieces:string[]=[];
 for(const part of (path.startsWith("/")?path:base+"/"+path).split("/")){
   if(part==="..")pieces.pop();
   else if(part && part!==".")pieces.push(part);
 }
 const full="/"+pieces.join("/");
 if(!full.startsWith(base+"/")) return {full,parents:[]};
 const parts=full.slice(base.length+1).split("/");
 const parents=[root];
 for(let i=1;i<parts.length;i++)parents.push(base+"/"+parts.slice(0,i).join("/"));
 return {full,parents};
}

export function useWorkspaceTree(env:string|null,root:string|null,enabled:boolean,preview:{path:string}|null,delta:string,fileRevision?:number){
 const [dirEntries,setEntries]=useState<Record<string,Node[]>>({});
 const [expandedDirs,setExpanded]=useState<Record<string,boolean>>({});
 const [error,setError]=useState("");
 const [revision,setRevision]=useState(0);
 const [fileSearch,setFileSearch]=useState("");
 const [searchResults,setResults]=useState<Array<{path:string;fileName:string}>>([]);
 const scrollTarget=useRef<HTMLButtonElement>(null);
 const pending=useRef("");
 const refresh=useCallback(()=>setRevision(x=>x+1),[]);
 const target=preview && root? treeTarget(root,preview.path):null;
 useEffect(()=>{
   setExpanded({});setEntries({});setError("");setFileSearch("");pending.current="";
 },[env,root]);
 useEffect(()=>{
   if(!enabled || !root)return;
   const selected=preview?treeTarget(root,preview.path):null;
   pending.current=selected?.full??"";
   setFileSearch("");
   setExpanded(prev=>({...prev,[root]:true,...Object.fromEntries((selected?.parents??[]).map(p=>[p,true]))}));
 },[enabled,env,root,preview]);
 useEffect(()=>{
   if(scrollTarget.current && pending.current===target?.full && !fileSearch){
     scrollTarget.current.scrollIntoView?.({block:"nearest",inline:"nearest"});
     pending.current="";
   }
 },[dirEntries,expandedDirs,fileSearch,target?.full,preview]);
 useEffect(()=>{
   if(!enabled)return;
   const id=setTimeout(refresh,350);
   return ()=>clearTimeout(id);
 },[enabled,delta,fileRevision,refresh]);
 useEffect(()=>{
   if(!enabled||!env||!root||!isTauriRuntime()||!expandedDirs[root])return;
   let stale=false,busy=false;
   async function sync(){
     if(stale||busy||document.hidden)return;
     busy=true;
     const failed:string[]=[];
     const paths=Object.keys(expandedDirs).filter(d=>expandedDirs[d] && treeTarget(root!,d).parents.every(parent=>expandedDirs[parent]));
     // Read only open branches, at most three simultaneous requests (including over SSH).
     const next:Record<string,Node[]>={};
     const worker=async()=>{
       while(!stale && paths.length){
         const dir=paths.shift()!;
         try{
           const {entries}=await codexService.workspaceReadDir(env!,root!,dir);
           next[dir]=(entries??[]).filter(e=>e.fileName!==".git").map(e=>({
             path:dir.replace(/\/+$/,"")+"/"+e.fileName,name:e.fileName,isDirectory:e.isDirectory
           })).sort((a,b)=>Number(b.isDirectory)-Number(a.isDirectory)||a.name.localeCompare(b.name));
         }catch{failed.push(dir);}
       }
     };
     await Promise.all([worker(),worker(),worker()]);
     if(stale)return;
     const gone=(dir:string)=>dir!==root && treeTarget(root!,dir).parents.some((parent,i,parents)=>{
       const child=parents[i+1]??dir;
       return next[parent] && !next[parent].some(entry=>entry.path===child && entry.isDirectory);
     });
     const prune=<T,>(dirs:Record<string,T>)=>Object.fromEntries(Object.entries(dirs).filter(([path])=>!gone(path)));
     setEntries(prev=>prune({...prev,...next}));
     if(Object.keys(expandedDirs).some(gone))setExpanded(prune);
     setError(failed.some(dir=>!gone(dir))?"部分目录无法读取，点击刷新重试":"");
     busy=false;
   }
   void sync();
   const id=setInterval(sync,8000);
   window.addEventListener("focus",sync);
   document.addEventListener("visibilitychange",sync);
   return ()=>{stale=true;clearInterval(id);window.removeEventListener("focus",sync);document.removeEventListener("visibilitychange",sync);};
 },[enabled,env,root,expandedDirs,revision]);
 useEffect(()=>{
   if(!enabled||!env||!root||!fileSearch.trim()||!isTauriRuntime()){setResults([]);return;}
   let stale=false;
   const timer=setTimeout(async()=>{
     try{
       const res=await codexService.workspaceFuzzySearch(env,root,fileSearch.trim());
       if(!stale)setResults((res.files??[]).slice(0,30).map(f=>({path:f.path,fileName:f.file_name||f.path.split("/").pop()||f.path})));
     }catch{if(!stale)setResults([]);}
   },150);
   return ()=>{stale=true;clearTimeout(timer);};
 },[enabled,fileSearch,env,root,revision]);
 const toggleDir=(dir:string)=>setExpanded(prev=>({...prev,[dir]:!prev[dir]}));
 const collapseAll=()=>setExpanded(root?{[root]:true}:{});
 return {collapseAll,dirEntries,expandedDirs,toggleDir,scrollTarget,target,refresh,error,fileSearch,setFileSearch,searchResults};
}
