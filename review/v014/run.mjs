import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { staged, baseline } from './stage.mjs'

const out=resolve(process.argv[2] ?? '.build/v014')
mkdirSync(out,{recursive:true})
const box=(text,x=40,y=40,w=340,h=100,color='blue')=>({type:'box',text,x,y,w,h,color})
const card=(text,color)=>[box(text,40,40,400,120,color)]
const note=(text,x,y)=>({type:'notes',x,y,rows:[[text]],colors:['yellow']})
const code=(text,x,y)=>({type:'code',code:text,x,y,language:'typescript',filename:'notification.ts'})
const json=x=>JSON.stringify(x,null,2)
const results={baseline,cases:[],alternatives:[]}

async function full(ctx,create,after,index) {
  const {page,call,paint,read}=ctx
  const version=()=>read().revision
  const records=()=>read().snapshot.store
  const write=(tool,args)=>call(tool,{expectedRevision:version(),...args})
  const draw=(frame,items)=>write('board_draw',{frame,items})
  const refs={}
  async function add(name,x,y,w=480,h=200,items=card(name)) {
    const {frameId}=await draw({name,x,y,w,h},items)
    refs[name]=frameId
    return frameId
  }
  const calls=[]
  async function act(name,args) {
    const input={boardId:ctx.boardId,...(name==='frame_list'?{}:{expectedRevision:version()}),...args}
    calls.push({name,preview:!!args.dryRun,bytes:Buffer.byteLength(JSON.stringify(input))})
    return call(name,input)
  }
  let preview
  async function plan(args) {
    const saved=read()
    preview=await act('spike_frame',{...args,dryRun:true})
    assert.deepEqual(read(),saved)
    const result=await act('spike_frame',args)
    assert.deepEqual(preview.bounds,result.bounds)
    assert.deepEqual(preview.moves,result.moves)
    return result
  }
  let revision,initial
  async function begin(){
    await paint()
    revision=version()
    initial=records()
  }
  const unchanged=(except=[])=>{
    for (const [id,s] of Object.entries(initial)) if (!except.includes(id)) assert.deepEqual(records()[id],s)
  }
  const metrics=await create({after,page,call,paint,write,act,plan,begin,unchanged,records,add,refs,initial:()=>initial})
  await paint()
  const label=after?'after':'before'
  const file=index+'-'+label+'.png'
  async function render(){
    await page.evaluate(async camera=>{
      window.spikeEditor.setCamera(camera)
      await document.fonts.ready
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    },metrics.camera)
    const geometry=await page.evaluate(refs=>{
      const get=el=>{
        if (!el) return null
        const {x,y,width:w,height:h}=el.getBoundingClientRect()
        const round=n=>Math.round(n*100)/100
        return [x,y,w,h].map(round)
      }
      const frames={}
      for (const [name,id] of Object.entries(refs)) {
        const root=document.querySelector('.tl-shape[data-shape-id="'+id+'"]')
        frames[name]={body:get(root?.querySelector('.tl-frame__body')),title:get(root?.querySelector('.tl-frame-heading-hit-area'))}
      }
      return frames
    },refs)
    for (const g of Object.values(geometry)) assert(g.body && g.title)
    return geometry
  }
  const geometry=await render()
  await page.locator('.canvas').screenshot({path:resolve(out,file),animations:'disabled'})
  await page.reload()
  await page.locator('.tl-canvas').first().waitFor()
  await paint()
  assert.deepEqual(await render(),geometry)
  const measured=metrics.check(geometry)
  const writes=version()-revision
  assert.equal(writes,index===3 && after ? 0 : 1)
  const result={file,writes,calls,geometry,...measured}
  console.log(index,label,measured)
  return result
}
const clearance=(a,b)=>+(b.title[1]-a.body[1]-a.body[3]).toFixed(2)
const gap=(a,b)=>+(b.body[1]-a.body[1]-a.body[3]).toFixed(2)
const cases=[
  ['Vertical space',async({after,add,begin,act,records})=>{
    const content=[code('export type Alert = {\n  id: string\n  message: string\n}',90,90),
      box('Publish a versioned event',620,90,910,250),note('Review the payload',80,845)]
    const a=await add('2b · Extension',0,0,3080,1060,content)
    const b=await add('2c · Versioned payloads',0,1250,3080,1060,
      [box('Decode by schema version',80,85,1250,230,'green'),box('Validate before delivery',1500,85,1380,230)])
    await begin()
    await act('board_layout',{shapeIds:[a,b],mode:'column'})
    const g=records()[b].y-records()[a].y-1060
    assert.equal(g,after?160:32)
    return {camera:{x:430,y:240,z:0.25},check:frames=>{
      const [one,two]=Object.values(frames)
      const clear=clearance(one,two)
      assert(after?clear>12:clear<0)
      return {gap:g,titleClearancePx:clear}
    }}
  }],
  ['Reflow',async({after,add,begin,act,plan,unchanged,records,initial})=>{
    const a=await add('1 · Compose',0,0)
    const b=await add('2 · Validate',0,360,480,200,card('Check the schema','green'))
    const c=await add('3 · Deliver',0,720,480,200,card('Publish the event','violet'))
    await add('Separate column',620,360,480,200,card('Keep this in place','orange'))
    await begin()
    if (after) await plan({frameId:a,grow:{w:480,h:450},reflow:true})
    else await act('frame_update',{frameId:a,h:450})
    const moved=[b,c].map(id=>records()[id].y-initial()[id].y)
    assert.deepEqual(moved,after?[250,250]:[0,0])
    unchanged([a,b,c])
    return {camera:{x:310,y:170,z:0.46},check:f=>{
      const [one,two,three]=Object.values(f)
      assert(after?clearance(one,two)>30:gap(one,two)<0)
      assert(clearance(two,three)>30)
      return {moved,bodyGapPx:gap(one,two)}
    }}
  }],
  ['Collision check',async({after,add,begin,write,act,refs,unchanged})=>{
    await add('Existing contract',0,0,580,330,[code('type Payload = {\n  id: string\n  timestamp: number\n  owner: string\n}',40,40)])
    await begin()
    const frame={name:'Proposed change',x:220,y:105,w:480,h:220}
    const items=card('Queue for delivery','red')
    const {name,w,h,x,y}=frame
    const args=after?{create:{name,w,h},at:{x,y},items}:{frame,items}
    const tool=after?'spike_frame':'board_draw'
    const preview=await act(tool,{...args,dryRun:true})
    const warnings=after?preview.issues.map(s=>s.split(':')[0]):preview.warnings
    if (after) {
      assert.deepEqual(warnings,['frame-overlap'])
      await assert.rejects(act(tool,args),/BLOCKED/)
    } else {
      assert.deepEqual(warnings,[])
      refs[name]=(await act(tool,args)).frameId
    }
    unchanged()
    return {camera:{x:165,y:160,z:1},check:f=>{
      const [one,two]=Object.values(f)
      assert.equal(!!two,!after)
      if (two) assert(gap(one,two)<0 && two.body[0]<one.body[0]+one.body[2])
      return {warnings,visibleFrames:Object.keys(f).length}
    }}
  }],
  ['Relative placement',async({after,add,begin,act,refs,records,unchanged})=>{
    const anchor=await add('Source',170,25)
    await add('Notes',790,25,480,200,card('Unrelated work','orange'))
    await begin()
    const create={name:'Downstream',w:480,h:200}, items=card('Send a receipt','green')
    let result
    if (after) result=await act('spike_frame',{create,relative:{anchor,side:'below'},items})
    else {
      const {frames}=await act('frame_list',{})
      const a=frames.find(s=>s.frameId===anchor)
      result=await act('board_draw',{frame:{...create,x:a.x,y:a.y+a.h+160},items})
    }
    refs.Downstream=result.frameId
    unchanged()
    const {x,y}=records()[result.frameId]
    assert.deepEqual({x,y},{x:170,y:385})
    return {camera:{x:-80,y:120,z:0.76},check:()=>({x,y})}
  }],
  ['Grow around content',async({after,add,begin,act,plan,records,unchanged})=>{
    const a=await add('Payload checklist',0,0)
    await begin()
    const items=[note('Verify the owner',40,210),box('Review fallback behaviour',280,230,400,150,'violet')]
    if (after) await plan({frameId:a,items}); else await act('board_draw',{frameId:a,items})
    unchanged([a])
    const {w,h}=records()[a].props
    assert.deepEqual([w,h],after?[720,450]:[480,200])
    const children=Object.values(records()).filter(s=>s.parentId===a)
    assert.equal(children.length,3)
    return {camera:{x:130,y:110,z:1},check:f=>{
      const [one]=Object.values(f)
      assert(Math.abs(one.body[2]-w)<4 && Math.abs(one.body[3]-h)<4)
      return {w,h,bottomMargin:h-410,rightMargin:w-680}
    }}
  }]
]

for (const [i,[name,run]] of cases.entries()) {
  const pair={name}
  for (const after of [false,true]) {
    const label=after?'after':'before'
    pair[label]=await staged(after,async open=>full(await open('study'),run,after,i+1))
  }
  if (i===3) assert.deepEqual(pair.before.geometry,pair.after.geometry)
  results.cases.push(pair)
}
// Compare the closest successful workarounds, including every preview.
for (const candidate of [false,true]) await staged(candidate,async open=>{
  const {read,call}=await open('alternatives')
  const invoke=(tool,args)=>call(tool,{expectedRevision:read().revision,...args})
  const frames=[]
  for (const [name,x,y] of [['Compose',0,0],['Validate',0,360],['Deliver',0,720],['Other',620,360]]) {
    frames.push((await invoke('frame_create',{name,x,y,w:480,h:200})).frameId)
  }
  const calls=[]
  const start=read().revision
  async function step(tool,args) { calls.push(tool); return invoke(tool,args) }
  await step('frame_update',{frameId:frames[0],h:450})
  if (candidate) await step('board_layout',{mode:'space-frames',shapeIds:frames})
  else await step('board_move',{shapeIds:frames.slice(1,3),dx:0,dy:250})
  const finalY=frames.map(id=>read().snapshot.store[id].y)
  assert.deepEqual(finalY,[0,610,970,360])
  results.alternatives.push({task:'reflow',candidate,calls,writes:read().revision-start,finalY})
  if (!candidate) {
    const frameId=frames[3]
    const items=[note('Verify the owner',40,210),box('Review fallback behaviour',280,230,400,150,'violet')]
    const rev=read().revision
    const steps=[]
    const run=(tool,args)=>{steps.push({tool,preview:!!args.dryRun});return invoke(tool,{frameId,...args})}
    const check=await run('board_draw',{items,dryRun:true})
    assert(check.warnings.includes('outside-frame'))
    await run('frame_update',{w:720,h:450})
    await run('board_draw',{items})
    const {w,h}=read().snapshot.store[frameId].props
    assert.deepEqual([w,h],[720,450])
    results.alternatives.push({task:'fit',candidate,calls:steps,writes:read().revision-rev,warnings:check.warnings,w,h})
  }
})
writeFileSync(resolve(out,'results.json'),json(results)+'\n')
