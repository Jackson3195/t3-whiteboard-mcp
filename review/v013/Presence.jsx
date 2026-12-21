import {createPortal} from 'react-dom';
import {Eye,EyeOff,LocateFixed} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {Box,useValue} from 'tldraw';
import {focusFrame} from './focus.js';

const palette=['#6044c8','#096ea0','#b45309','#a32a70'];
const css=`
.presence-layer {position:absolute;inset:0;z-index:320;pointer-events:none;overflow:hidden;font:600 12px/1.4 -apple-system,system-ui,sans-serif}
.presence-layer button {pointer-events:auto;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:7px;padding:5px 9px;cursor:pointer;font:inherit}
.presence-layer button[aria-pressed=true] {background:var(--accent);color:white}
.presence-options {display:flex;align-items:center;gap:1px} .presence-options button[aria-pressed=true]{background:var(--accent);color:white}
.presence-box {position:absolute;outline:2px solid var(--ink);border-radius:9px;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.presence-chip {position:absolute;display:flex;align-items:center;gap:6px;min-width:0;max-width:min(340px,90%);color:white;background:var(--ink);box-shadow:0 1px 5px #0002;border-radius:7px;padding:5px 9px}
.presence-chip span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.presence-chip button{flex:none;color:white;background:transparent;border:1px solid #ffffff70;padding:1px 5px}
.presence-chip i{flex:none;width:7px;height:7px;border-radius:100%;background:white;animation:signal 1.4s ease infinite}
.presence-done{animation:leave 2.15s ease forwards}
@keyframes signal {50%{opacity:.35}}
@keyframes leave {0%,76%{opacity:1}100%{opacity:0}}
@media(prefers-reduced-motion:reduce){.presence-chip i,.presence-done{animation:none}}
`;
function Marker({event:e,editor,board,slot,follow,dirty,busy}) {
  const view=useValue('presence bounds',()=>{
    if(e.revision>board.revision) return null;
    const page=editor.getCurrentPageId();
    let bounds;
    if(e.zone) {
      if(e.zone.pageId!==page) return null;
      bounds=Box.From(e.zone);
    } else {
      const rects=e.shapeIds.map(id=>editor.getAncestorPageId(id)===page && editor.getShapePageBounds(id)).filter(Boolean);
      if(!rects.length) return null;
      bounds=Box.Common(rects);
    }
    const {x,y}=editor.pageToViewport(bounds);
    const zoom=editor.getZoomLevel(), w=bounds.w*zoom, h=bounds.h*zoom;
    const {w:width,h:height}=editor.getViewportScreenBounds();
    const dx=x+w/2-width/2, dy=y+h/2-height/2;
    const off=x>width || y>height || x+w<0 || y+h<0;
    const direction=['→','↘','↓','↙','←','↖','↑','↗'][(8+Math.round(Math.atan2(dy,dx)*4/Math.PI))%8];
    return {bounds,x,y,w,h,width,height,off,direction,interacting:editor.getEditingShapeId() || editor.inputs.getIsPointing()};
  },[e,editor,board.revision]);
  const last=useRef();
  function jump(){
    if(view && !dirty && !busy && !editor.getEditingShapeId() && !editor.inputs.getIsPointing() && view.width>0 && view.height>0)
      focusFrame(editor,view.bounds);
  }
  useEffect(()=>{
    if(!view || !follow || last.current===e || view.interacting || dirty || busy || !view.width || !view.height) return;
    last.current=e;
    if(view.off) jump();
  },[view,follow,e,dirty,busy]);
  if(!view) return null;
  const {x,y,w,h,width,height,off,direction}=view, done=e.state==='done';
  const left=off ? 12 : Math.max(8,Math.min(width-316,x-10));
  const top=off ? 64+slot*38 : Math.min(height-34,Math.max(5,y-37-slot*30));
  return <div data-actor={e.actor} data-phase={e.state} data-rev={e.revision} className={done?'presence-done':''}
    style={{'--ink':done?'#06724a':palette[e.color]}}>
    {!off && <div className="presence-box" style={{left:x-9,top:y-9,width:w+18,height:h+18}}/>}
    <div className="presence-chip" style={{left,top}}>
      {off ? direction : done ? '✓' : <i/>}
      <span>{e.agent} · {e.label}</span>
      {off && <button disabled={dirty||busy} onClick={jump}>Jump to agent</button>}
    </div>
  </div>;
}
export function Presence({app,editor,board,dirty,busy}) {
  const [events,setEvents]=useState([]);
  const [shown,show]=useState(true);
  const [following,follow]=useState(null);
  useEffect(()=>{
    const timers=new Map(), colors=new Map();
    const clear=actor=>{
      clearTimeout(timers.get(actor)); timers.delete(actor);
      setEvents(list=>list.filter(e=>e.actor!==actor));
    };
    app.onActivity=msg=>{
      if(!msg) {for(const actor of timers.keys()) clear(actor); follow(null);return;}
      if(msg.boardId!==board.boardId) return;
      const e=msg.activity;
      clear(e.actor);
      if(e.state==='clear' || e.ttl<=0) {follow(id=>id===e.actor?null:id); return;}
      if(!colors.has(e.actor)) colors.set(e.actor,colors.size%palette.length);
      e.color=colors.get(e.actor);
      setEvents(list=>[...list,e]);
      timers.set(e.actor,setTimeout(()=>{clear(e.actor);follow(id=>id===e.actor?null:id);},e.ttl));
    };
    const canvas=editor.getContainer(), stop=()=>follow(null);
    canvas.addEventListener('pointerdown',stop,true);
    canvas.addEventListener('wheel',stop,true);
    return ()=>{
      for(const timer of timers.values()) clearTimeout(timer);
      app.onActivity=null;
      canvas.removeEventListener('pointerdown',stop,true);
      canvas.removeEventListener('wheel',stop,true);
    };
  },[app,editor,board.boardId]);
  const host=document.querySelector('.bar .actions');
  const visibility=shown?'Hide activity':'Show activity';
  const tracking=following?'Stop following':'Follow agent';
  return <div className="presence-layer">
    <style>{css}</style>
    {shown && events.slice(-4).map((e,slot)=><Marker key={e.actor+e.state+e.revision} {...{editor,board,slot,dirty,busy}} event={e} follow={following===e.actor}/>)}
    {host && createPortal(<div className="presence-options">
      {shown && events.length>4 && <small>+{events.length-4}</small>}
      <button aria-label={visibility} title={visibility} onClick={()=>{show(!shown);follow(null);}}>
        {shown?<Eye/>:<EyeOff/>}
      </button>
      {shown && <button aria-label={tracking} title={tracking} disabled={!following && !events.length}
        aria-pressed={!!following} onClick={()=>follow(following ? null : events.at(-1).actor)}><LocateFixed/></button>}
    </div>,host)}
  </div>;
}
