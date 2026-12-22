// Imported only by the disposable test server. One experimental dispatcher
// keeps model payloads measurable without committing to a public API.
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { documentFor } from './document.mjs'
import { drawingItems, draw, appendItems } from './draw.mjs'
import { patchFlow, patchSpec } from './patch.mjs'
import { planSequence, sequence } from './diagram.mjs'
import { edit } from './shapes.mjs'
import { measurer } from './measure-text.mjs'
import { planFrame, requirePlacement, frameRect, intersects } from './placement.mjs'
import { label } from '../shared/selection.mjs'
import { codeSize } from '../shared/code.mjs'

const guard = true // limits.mjs runs the original experiment and the proposed restrictions

function box(s) {
  const p=s.props
  if(s.rotation || (p.scale && p.scale!==1)) throw Error('Unsupported transform')
  if(s.type==='note') return {x:s.x,y:s.y,w:200,h:200+p.growY}
  if(s.type==='geo' && p.geo==='rectangle') return {...frameRect(s),h:p.h+p.growY}
  throw Error('Unsupported child')
}
function frames(doc) {
  const list=doc.children(doc.target().pageId)
  if(list.some(s=>s.type!=='frame'||s.rotation)) throw Error('Expected unrotated page frames only')
  return list.slice().sort((a,b)=>a.y-b.y || a.x-b.x)
}
const across=(a,b)=>a.x<b.x+b.w && b.x<a.x+a.w
async function inspect(doc,batch) {
  const issues=[], list=frames(doc), requests=[], entries=[]
  for(const [i,f] of list.entries()){
    const a=frameRect(f)
    for(const other of list.slice(i+1)){
      const b=frameRect(other),gap=b.y-a.y-a.h
      if(across(a,b)&&gap<160) issues.push({kind:gap<0?'frame-overlap':'frame-gap',ids:[f.id,other.id],gap})
    }
    const seen=[]
    for(const s of doc.children(f.id)){
      let b
      try { b=box(s) } catch { issues.push({kind:'unmeasured',id:s.id}); continue }
      if(b.x<0||b.y<0||b.x+b.w>a.w||b.y+b.h>a.h) issues.push({kind:'outside',id:s.id})
      for(const [id,c] of seen) if(intersects(b,c)) issues.push({kind:'overlap',ids:[id,s.id]})
      seen.push([s.id,b])
      if(!s.meta.whiteboardCode && label(s)){
        entries.push([s,b])
        requests.push({text:label(s),width:Math.max(1,b.w-32),size:{s:18,m:24,l:36,xl:44}[s.props.size]})
      }
    }
  }
  if(requests.length){
    const sizes=await batch(requests)
    entries.forEach(([s,b],i)=>{
      if(sizes[i].h+32>b.h) issues.push({kind:'possible-text-clip',id:s.id})
    })
  }
  return issues
}
function arrange(doc, columns) {
  const list=frames(doc), moves=[]
  const old=new Map(list.map(f=>[f.id,frameRect(f)]))
  if(columns){
    const ids=columns.flat()
    if(new Set(ids).size!==list.length || ids.length!==list.length || list.some(f=>!ids.includes(f.id))) throw Error('Specify each frame once')
    let x=Math.min(...list.map(f=>f.x))
    const top=Math.min(...list.map(f=>f.y))
    for(const col of columns){
      let y=top, width=0
      for(const id of col){
        const f=doc.frame(id)
        Object.assign(f,{x,y})
        y+=f.props.h+160
        width=Math.max(width,f.props.w)
      }
      x+=width+80
    }
  } else {
    const prior=[]
    for(const f of list){
      for(const s of doc.children(f.id)){
        const b=box(s)
        if(b.x<0||b.y<0) throw Error('Manual inset required')
        if(b.x+b.w>f.props.w) f.props.w=b.x+b.w+40
        if(b.y+b.h>f.props.h) f.props.h=b.y+b.h+40
      }
      for(const other of prior){
        const b=frameRect(other)
        if(!across(frameRect(f),b) || f.y>=b.y+b.h+160) continue
        if(guard && !across(old.get(f.id),old.get(other.id))) throw Error('New column conflict')
        if(guard && old.get(f.id).x!==old.get(other.id).x) throw Error('Ambiguous stack')
        f.y=b.y+b.h+160
      }
      prior.push(f)
    }
  }
  for(const f of list) if(!isDeepStrictEqual(old.get(f.id),frameRect(f))){
    doc.frame(f.id,true)
    if(Math.max(f.props.w,f.props.h)>100000) throw Error('Frame too large')
    moves.push({id:f.id,...frameRect(f)})
  }
  return moves
}

const fingerprint=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex')
export function stamp(doc,frameId,spec,ids){
  doc.records[frameId].meta.sequenceTrial={spec,children:ids.map(id=>[id,fingerprint(doc.records[id])])}
}
async function extend(doc,frame,phase,batch){
  const saved=frame.meta.sequenceTrial, list=doc.children(frame.id)
  if(!saved || saved.children.length!==list.length ||
    list.some((s,i)=>s.id!==saved.children[i][0] || fingerprint(s)!==saved.children[i][1]))
    throw Error('Missing identity or manual sequence change')
  const spec=sequence.parse({...saved.spec,phases:[...saved.spec.phases,phase]})
  const plan=await planSequence(spec,batch)
  const template={...doc,records:{},children:()=>[]}
  const ids=appendItems(template,frame.id,plan.items)
  for(const [i,s] of list.entries()){
    const next=template.records[ids[i]]
    if(s.type==='arrow' && s.props.dash==='dotted'){
      doc.shape(s.id,true)
      s.props.end.y=next.props.end.y
    }
    if(!isDeepStrictEqual(s,{...next,id:s.id,index:s.index})) throw Error('Lane or prefix changed')
  }
  const added=appendItems(doc,frame.id,plan.items.slice(list.length))
  frame.props.h=Math.max(frame.props.h,plan.frame.h)
  frame.props.w=Math.max(frame.props.w,plan.frame.w)
  stamp(doc,frame.id,spec,[...list.map(s=>s.id),...added])
  return added
}

export function register(tool,store,thread,panels,id){
  tool('spike','Disposable experiment',{
    boardId:id,expectedRevision:z.int().positive(),op:z.enum(['inspect','repair','columns','preview','relative','mixed','replace','append']),
    reflow:z.boolean().optional(),frameId:id.optional(),shapeId:id.optional(),columns:z.array(z.array(id).min(1)).optional(),
    item:z.record(z.string(),z.unknown()).optional(),patch:patchSpec.optional(),
    find:z.string().min(1).optional(),replacement:z.string().optional(),phase:z.record(z.string(),z.unknown()).optional()
  },async args=>{
    const doc=documentFor(store,thread,args)
    const {boardId,revision}=doc
    const batch=measurer(panels,thread,doc)
    const {op,shapeId,frameId,patch}=args
    if(op==='inspect'){
      const issues=await inspect(doc,batch)
      if(!guard) return {...doc.unchanged(),issues}
      return {...doc.unchanged(),issues:issues.filter(i=>i.kind!=='unmeasured'),
        unmeasured:issues.filter(i=>i.kind==='unmeasured').map(i=>i.id)}
    }
    if(['repair','columns','preview'].includes(op)){
      if(doc.bindings.length) throw Error('Bound shapes require review')
      const moves=arrange(doc,op==='columns'?args.columns:null)
      if(op==='preview'){
        const live=panels.active(thread).filter(p=>p.boardId===boardId)
        if(live.length!==1) throw Error('Choose one viewer')
        await panels.command(thread,live[0].panelId,{command:'preview',boardId,revision,moves})
        return {...doc.unchanged(),moves}
      }
      const remaining=await inspect(doc,batch)
      return {...(moves.length?doc.commit():doc.unchanged()),moves,remaining}
    }
    if(op==='replace'){
      const s=doc.shape(shapeId,true),src=label(s),at=src.indexOf(args.find)
      if(!s.meta.whiteboardCode||!args.find||at<0||at!==src.lastIndexOf(args.find)||args.replacement===undefined)
        throw Error('Expected one exact match')
      if(guard && s.meta.whiteboardCode.highlightLines.length &&
          args.find.split('\n').length!==args.replacement.split('\n').length)
        throw Error('Remap highlights first')
      const code=src.slice(0,at)+args.replacement+src.slice(at+args.find.length)
      const region={x:s.x,y:s.y,...codeSize(code,s.meta.whiteboardCode)}
      if((!guard || region.w>s.props.w || region.h>s.props.h) && doc.children(s.parentId).some(o=>o.id!==s.id && intersects(region,box(o)))) throw Error('Sibling collision')
      return edit(doc,{changes:[{shapeId,code}]},panels,thread)
    }
    if(op==='relative'){
      const anchor=doc.shape(shapeId), a=box(anchor)
      const frame=doc.frame(anchor.parentId,true)
      const [item]=drawingItems.parse([{...args.item,x:0,y:a.y}])
      if(!['code','box'].includes(item.type)) throw Error('Expected code or box')
      const b={x:a.x+a.w+40,y:a.y,...(item.type==='code'?codeSize(item.code,item):{w:item.w,h:item.h})}
      for(const c of doc.children(frame.id).map(box).sort((a,b)=>a.x-b.x)){
        if(intersects(b,{x:c.x-40,y:c.y-40,w:c.w+80,h:c.h+80})) b.x=c.x+c.w+40
      }
      return draw(store,thread,{...args,frameId:frame.id,fit:true,reflow:guard?!!args.reflow:true,items:[{...item,x:b.x}]},panels)
    }
    const frame=doc.frame(frameId,true),old=frameRect(frame)
    const check=async f=>{
      const plan=await planFrame(doc,f,old,false,panels,thread)
      requirePlacement(plan)
      return plan
    }
    if(op==='mixed'){
      // Retain native IDs and indices. Only the routing view sees proxy rectangles.
      const children=doc.children(frameId)
      const fixed=new Set(children.filter(s=>s.meta.whiteboardCode||s.type==='note').map(s=>s.id))
      if(doc.bindings.some(b=>fixed.has(b.toId)) || [...(patch.removeNodes??[]),...Object.keys(patch.relabel??{}),
        ...(patch.addEdges??[]).flatMap(e=>e.slice(0,2))].some(id=>fixed.has(id))) throw Error('Protected annotation')
      const routing=children.map(s=>fixed.has(s.id)?{...s,type:'geo',meta:{},props:{...box(s),growY:0,geo:'rectangle'}}:s)
      return patchFlow({...doc,children:id=>id===frameId?routing:doc.children(id)},args,batch,check)
    }
    const added=await extend(doc,frame,args.phase,batch)
    await check(frame)
    return {...doc.commit(),added}
  },false)
}
