// Isolated MCP session, real WebSocket panel, no T3 thread or live database.
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { BoardStore } from '../../server/store.mjs'
import { session } from '../../server/session.mjs'
import { startPanels } from '../../server/panel.mjs'
import { draw, drawingItems } from '../../server/draw.mjs'
import { schema, documentFor, validateReplacement } from '../../server/document.mjs'
import { getIndexAbove } from '@tldraw/utils'
import assert from 'node:assert/strict'
export const bytes = obj => Buffer.byteLength(JSON.stringify(obj))
export async function lab(run, width=1080) {
  const dir = mkdtempSync('/tmp/v010-spikes-')
  const store = new BoardStore(dir)
  const panels = await startPanels(store)
  const rpc = session(store, panels)
  await rpc.handle(JSON.stringify({threadId:'lab'}))
  let id = 0, browser
  try {
    const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || (existsSync(brave) ? brave : undefined)})
    const page = await browser.newPage({viewport:{width,height:760},colorScheme:'light'})
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    async function open(boardId) {
      async function call(name,args = {}) {
        const {result} = JSON.parse(await rpc.handle(JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',
          params:{name,arguments:{boardId,...args}}})))
        if (result.isError) throw new Error(result.content[0].text)
        return result.structuredContent
      }
      const {target} = await call('board_open')
      await page.goto('http://127.0.0.1:'+target.port+target.path)
      await page.locator('.tl-canvas').first().waitFor()
      const read = () => store.read('lab',boardId)
      async function paint() {
        await page.getByText('· v'+read().revision,{exact:true}).waitFor()
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise(r => requestAnimationFrame(()=>requestAnimationFrame(r)))
        })
        assert.deepEqual(errors,[])
      }
      await paint()
      return {boardId,call,page,paint,read}
    }
    return await run(open)
  } finally {
    await browser?.close()
    await rpc.close()
    await panels.close()
    store.close()
    rmSync(dir,{recursive:true})
  }
}

// Model one candidate handler *inside* the service. Build in memory and use
// the existing validated, revision-checked board_update as the commit boundary.
// This is not a registered tool and the full snapshot never comes from the model.
export function stage(ctx, {items, frame, x=0, y=0, decorate}, expectedRevision) {
  const {boardId, read} = ctx
  const doc = documentFor({read},'lab',{boardId,expectedRevision})
  const pageId = doc.target().pageId
  let frameId
  if(frame){
    const f = schema.types.shape.create({type:'frame',parentId:pageId,x,y,
      index:getIndexAbove(doc.children(pageId).at(-1)?.index ?? 'a0'),
      props:{name:frame.name,color:'black',w:frame.w,h:frame.h}})
    frameId=f.id
    doc.records[f.id]=f
  }
  const snapshot = {schema:schema.serialize(),store:doc.records}
  const temp = {read:()=>({revision:expectedRevision,snapshot}),update:()=>({})}
  const {shapeIds} = draw(temp,'lab',{boardId,expectedRevision,frameId,items:drawingItems.parse(items)})
  const shapes = shapeIds.map(id=>doc.records[id])
  decorate?.(shapes, doc.records)
  validateReplacement(snapshot)
  async function commit(){
    const {revision}=await ctx.call('board_update',{expectedRevision,snapshot})
    return {revision,frameId,shapeIds}
  }
  return {shapes,frameId,shapeIds,snapshot,commit}
}
export function rect(s){
  return {x:s.x,y:s.y,w:s.props.w,h:s.props.h}
}
export const box=(text,x,y,w=200,h=80) => ({type:'box',text,x,y,w,h})
export const arrow=(x,y,x2,y2,text) => ({type:'arrow',x,y,x2,y2,text})
export function chain(steps){
  return [...steps.map((text,i)=>box(text,40+i*300,40)),
    ...steps.slice(1).map((_,i)=>arrow(248+i*300,80,332+i*300,80))]
}
export function enclose(name,items){
  const cards=items.filter(i=>i.type==='box')
  return {items,frame:{name,w:Math.max(...cards.map(c=>c.x+c.w))+40,h:Math.max(...cards.map(c=>c.y+c.h))+40}}
}
export async function labels(page) {
  return page.locator('.tl-shape[data-shape-type="geo"] .tl-text-content').evaluateAll(els=>els.map(el=>{
    const b=el.closest('.tl-html-container').getBoundingClientRect()
    const r=document.createRange()
    r.selectNodeContents(el)
    const t=r.getBoundingClientRect()
    return {text:el.innerText,margin:Math.floor(Math.min(t.top-b.top,t.left-b.left,b.bottom-t.bottom,b.right-t.right))}
  }))
}

export function bind(records,link,from,to) {
  for(const [terminal,target] of [['start',from],['end',to]]){
    const b=schema.types.binding.create({type:'arrow',fromId:link.id,toId:target.id,
      props:{terminal,normalizedAnchor:{x:0.5,y:0.5},isExact:false,isPrecise:false,snap:'none'}})
    records[b.id]=b
  }
}

// Test the rendered line, which differs from the stored vector after binding.
export async function inspectPath(page,id,from,to,obstacles=[]){
  return page.evaluate(({id,from,to,obstacles})=>{
    const shape=id=>document.querySelector('.tl-shape[data-shape-id="'+id+'"]')
    const path=shape(id).querySelector('svg g path[stroke-width]')
    const len=path.getTotalLength(), matrix=path.getScreenCTM()
    const point=d=>path.getPointAtLength(d).matrixTransform(matrix)
    function distance(p,box){
      return Math.hypot(Math.max(box.left-p.x,0,p.x-box.right),Math.max(box.top-p.y,0,p.y-box.bottom))
    }
    const hit=obstacles.filter(k=>{
      const b=shape(k).getBoundingClientRect()
      for(let i=0;i<len;i++)if(distance(point(i),b)===0)return true
      return false
    })
    return {startGap:Math.round(distance(point(0),shape(from).getBoundingClientRect())),
      endGap:Math.round(distance(point(len),shape(to).getBoundingClientRect())),hits:hit.length}
  },{id,from,to,obstacles})
}
export function sequence(spec){
  const {participants,workstreams,phases,frame}=spec
  const colors=['light-blue','yellow','green']
  const x=40+470+(participants.length-1)*360+66
  let top=104
  const items=[{type:'sequence',x:40,y:40,participants,phases:phases.map(({name,messages})=>({name,
    messages:messages.map(([from,to,text,reply])=>({from,to,text,...(reply?{reply:true}:{})}))}))}]
  workstreams.forEach((text,i)=>items.push({type:'text',x:x+i*224,y:52,text,size:'l'}))
  for(const {messages,notes} of phases){
    if(notes.length!==workstreams.length)throw Error('One note slot per workstream')
    const h=Math.max(224,56*messages.length+32)
    notes.forEach((note,i)=>{
      if(note!==null)items.push({type:'notes',x:x+224*i,y:top+(h-200)/2,colors:[colors[i%3]],rows:[[note]]})
    })
    top+=h
  }
  return {items,frame:{name:frame,w:x+224*workstreams.length-24+40,h:top+40}}
}

// Trial for top-down flow. Remove DFS back edges for ranking only, then
// reinsert as curved native arrows. This intentionally has no lane allocator.
export function flow({nodes,edges,frame}, normalize=true) {
  const ids=Object.keys(nodes), out=new Map(ids.map(id=>[id,[]]))
  edges.forEach(([a,b],i)=>{
    if(a===b||!out.has(a)||!out.has(b))throw Error('Invalid edge')
    out.get(a).push([b,i])
  })
  const visiting=new Set(), seen=new Set(), back=new Set(), order=[]
  function visit(a){
    if(seen.has(a))return
    seen.add(a); visiting.add(a)
    for(const [b,i] of out.get(a)){
      if(visiting.has(b))back.add(i)
      else visit(b)
    }
    visiting.delete(a);order.unshift(a)
  }
  ids.forEach(visit)
  const rank=new Map(ids.map(id=>[id,0]))
  for(const a of order)for(const [b,i] of out.get(a))
    if(!back.has(i)) rank.set(b,Math.max(rank.get(b),rank.get(a)+1))
  const layers=ids.map(a=>ids.filter(b=>rank.get(b)===rank.get(a)))
  const width=320*Math.max(...layers.map(l=>l.length))+ (back.size?400:0)
  const cards=ids.map((id,i)=>{
    const n=nodes[id], layer=layers[i], diamond=n.shape==='diamond'
    const cx=width/2+(layer.indexOf(id)-(layer.length-1)/2)*320
    return box(n.text??n,cx-115,60+rank.get(id)*240+(diamond?0:34),230,diamond?148:80)
  })
  const center=id=>{const c=cards[ids.indexOf(id)];return [c.x+c.w/2,c.y+c.h/2]}
  const lines=edges.map(([a,b,t])=>arrow(...center(a),...center(b),t))
  const items=[...cards,...lines]
  return {items,frame:{name:frame,w:width,h:Math.max(...cards.map(c=>c.y+c.h))+60},
    decorate(shapes,records){
      ids.forEach((id,i)=>{if(nodes[id].shape==='diamond')shapes[i].props.geo='diamond'})
      // tldraw moves bound arrows just above their higher endpoint. Encode
      // this order upfront to avoid an unsolicited editor change on sync.
      if(normalize){
        const slots=shapes.map(s=>s.index)
        ids.forEach((_,k)=>{
          shapes[k].index=slots.shift()
          edges.forEach(([a,b],i)=>{
            if(Math.max(ids.indexOf(a),ids.indexOf(b))===k)shapes[cards.length+i].index=slots.shift()
          })
        })
      }
      edges.forEach(([a,b],i)=>{
        const e=shapes[cards.length+i]
        bind(records,e,shapes[ids.indexOf(a)],shapes[ids.indexOf(b)])
        if(back.has(i)) e.props.bend=(center(a)[0]>=center(b)[0]?1:-1)*220
      })
    }}
}
export const overlaps=(a,b)=> a.x<b.x+b.w && b.x<a.x+a.w && a.y<b.y+b.h && b.y<a.y+a.h
export function place(bounds,existing){
  if(existing.some(s=>s.rotation||!['geo','frame'].includes(s.type)))throw Error('Needs measured geometry')
  const occupied=existing.map(s=>({...rect(s),h:s.props.h+(s.props.growY||0)}))
  const candidates=[{x:0,y:0},...occupied.flatMap(b=>[{x:b.x+b.w+80,y:b.y},{x:b.x,y:b.y+b.h+80}])]
  return candidates.sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y))
    .find(p=>occupied.every(b=>!overlaps({...p,...bounds},{x:b.x-40,y:b.y-40,w:b.w+80,h:b.h+80})))
}

export async function visibility(page){
  return page.evaluate(()=>{
    const rects=[...document.querySelectorAll('.tl-shape[data-shape-type="text"],.tl-shape[data-shape-type="note"]')]
    const palette=document.querySelector('[data-testid="style.panel"]')?.getBoundingClientRect()
    const inside=rects.filter(el=>{
      const b=el.getBoundingClientRect()
      return b.left>=0&&b.top>=48&&b.right<=innerWidth&&b.bottom<=innerHeight
    })
    const covered=inside.filter(el=>{
      const b=el.getBoundingClientRect()
      return palette && b.right>palette.left&&b.left<palette.right&&b.bottom>palette.top&&b.top<palette.bottom
    })
    return {inView:inside.length,coveredByPalette:covered.length}
  })
}

// Deliberately narrow validator for local axis-aligned rectangle flows.
// Sequence lifelines are not connectors. No automatic repairs or label edits.
export async function preflight({items,frame}){
  const boxes=items.filter(i=>i.type==='box'),errors=[]
  if(!boxes.length||items.some(i=>!['box','arrow'].includes(i.type)))throw Error('Unsupported geometry')
  const {items:fitted}=await (await import('../../skills/whiteboard-drawing/scripts/fit-rows.mjs')).fitRows({
    columns:[{width:boxes[0].w}],rows:boxes.map(b=>[b.text])})
  boxes.forEach((b,i)=>{
    if(b.w!==boxes[0].w)throw Error('Only equal width boxes')
    if(fitted[i].h>b.h)errors.push('possible-text-clip')
    if(boxes.slice(0,i).some(a=>overlaps(a,b)))errors.push('overlap')
    if(b.x<0||b.y<0||b.x+b.w>frame.w||b.y+b.h>frame.h)errors.push('outside-frame')
  })
  for(const e of items.filter(i=>i.type==='arrow')){
    const targets=[[e.x,e.y],[e.x2,e.y2]].map(([x,y])=>boxes.filter(b=>
      Math.hypot(Math.max(0,b.x-x,x-b.x-b.w),Math.max(0,b.y-y,y-b.y-b.h))<=24))
    if(targets.some(t=>t.length!==1)||targets[0][0]===targets[1][0])errors.push('unresolved-connector')
  }
  return [...new Set(errors)]
}

// Shared accuracy gate for the scripted runs and the human-readable pilot.
export async function trial(ctx,side,input){
  const start=performance.now()
  let frameId,revision
  const before=side==='before'
  if(before){
    const {items,...frame}=input
    const f=await ctx.call('frame_create',{x:0,y:0,...frame,expectedRevision:1})
    frameId=f.frameId
    ;({revision}=await ctx.call('board_draw',{frameId,items,expectedRevision:f.revision}))
  }else{
    ;({frameId,revision}=await stage(ctx,sequence(input),1).commit())
  }
  await ctx.call('frame_focus',{frameId})
  await ctx.paint()
  const elapsed=performance.now()-start
  const {shapes}=await ctx.call('board_read',{compact:true})
  const frame=shapes.find(s=>s.id===frameId)
  const children=shapes.filter(s=>s.parentId===frameId)
  assert.equal(children.length,20)
  assert.equal(children.filter(s=>s.type==='note').length,4)
  const phases=children.filter(s=>s.type==='geo'&&s.color==='violet').sort((a,b)=>a.y-b.y)
  assert.equal(phases.length,2)
  for (const p of phases) {
    const notes=children.filter(s=>s.type==='note'&&Math.abs(s.y+100-p.y-p.h/2)<1)
    assert.equal(notes.length,2)
    assert.ok(notes.every(n=>n.x+200<=frame.w && n.y+200<=frame.h))
  }
  assert.equal((await visibility(ctx.page)).inView,6)
  return {ms:+elapsed.toFixed(2),writes:revision-1,agentRequests:before?3:1,internalOperations:before?3:2,
    inputBytes:bytes(input),texts:children.map(c=>c.text).filter(Boolean).sort()}
}
