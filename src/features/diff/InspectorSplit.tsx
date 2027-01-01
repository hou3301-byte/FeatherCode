import {useRef, useState, type ReactNode} from "react";
import {PanelLeftClose,PanelLeftOpen} from "lucide-react";

export function InspectorSplit({title, actions, list, children}:{
  title:string;actions?:ReactNode;list:ReactNode;children:ReactNode;
}) {
  const [collapsed,collapse]=useState(false);
  const [width,setWidth]=useState<number>();
  const root=useRef<HTMLDivElement>(null);
  const drag=useRef<{start:number;size:number} | null>(null);
  function resize(size:number){
    const available=root.current?.clientWidth??0;
    setWidth(Math.max(125,Math.min(size,available-154)));
  }
  return <div ref={root} className="fc-inspector-split">
    <div className="fc-browser" hidden={collapsed} style={{width:width??"clamp(140px, 49%, 300px)"}}>
      <div className="fc-browser-tools">
        <strong>{title}</strong>
        {actions}
        <button type="button" title={"收起"+title} aria-label={"收起"+title} onClick={()=>collapse(true)}><PanelLeftClose/></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">{list}</div>
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={"调整"+title+"宽度"}
        aria-valuenow={width??undefined}
        className="fc-browser-resize"
        onPointerDown={e=>{
          if(e.button!==0)return;
          e.preventDefault();
          drag.current={start:e.clientX,size:e.currentTarget.parentElement!.clientWidth};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{if(drag.current)resize(drag.current.size+e.clientX-drag.current.start);}}
        onLostPointerCapture={()=>{drag.current=null;}}
        onDoubleClick={()=>setWidth(undefined)}
        onKeyDown={e=>{
          if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
            e.preventDefault();
            resize(e.currentTarget.parentElement!.clientWidth+(e.key==="ArrowLeft"?-16:16));
          }
        }}/>
    </div>
    {collapsed&&<button type="button" className="fc-restore-list" title={"展开"+title} aria-label={"展开"+title}
      onClick={()=>collapse(false)}><PanelLeftOpen size={15}/></button>}
    <div className="fc-preview-pane">{children}</div>
  </div>;
}
