import assert from 'node:assert/strict'
import { staged } from './stage.mjs'

const checks=[]
const pass=name=>{checks.push(name);console.log('PASS',name)}
const box={type:'box',x:40,y:40,w:300,h:90,text:'Incoming request'}
const code={type:'code',language:'typescript',x:40,y:190,code:'type ID = string\n'.repeat(8)}
for (const after of [false,true]) await staged(after,async open=>{
  const ctx=await open('native')
  const {read,call,paint}=ctx
  const save=(tool,args)=>call(tool,{expectedRevision:read().revision,...args})
  const first=await save('board_diagram',{frame:'First',diagram:{steps:['One','Two']}})
  const second=await save('board_diagram',{frame:'Second',diagram:{steps:['One','Two']}})
  const gap=second.bounds.y-first.bounds.y-first.bounds.h
  assert.equal(gap,after?160:80)
  pass('Native diagram gap '+gap)
  const {frameId}=await save('frame_create',{name:'Code',x:1700,y:0,w:440,h:200})
  await save('board_draw',{frameId,items:[code]})
  assert(read().snapshot.store[frameId].props.h>400)
  pass('Code already expands on '+(after?'candidate':'baseline'))
  if (!after) return
  const dry=args=>save('spike_frame',{...args,dryRun:true})
  const apply=args=>save('spike_frame',args)
  const blocked=async(args,pattern)=>{
    const before=read()
    await assert.rejects(apply(args),pattern)
    assert.deepEqual(read(),before)
  }
  const target=await save('frame_create',{name:'Target',x:4000,y:0,w:480,h:200})
  const next=await save('frame_create',{name:'Next',x:4000,y:360,w:480,h:200})
  const grow={frameId:target.frameId,grow:{w:480,h:450},reflow:true}
  await blocked({...grow,reflow:false},/BLOCKED/)
  pass('No reflow without opt-in')
  const snapshot=read().snapshot
  snapshot.store[next.frameId].isLocked=true
  await save('board_update',{snapshot})
  assert.deepEqual((await dry(grow)).issues,['locked-frame:'+next.frameId])
  await blocked(grow,/locked-frame/)
  pass('Locked neighbour cancels entire change')
  await blocked({...grow,expectedRevision:1},/conflict/i)
  pass('Stale revision refused')
  snapshot.store[next.frameId].isLocked=false
  await save('board_update',{snapshot})
  const codeResult=await apply({frameId:target.frameId,items:[code],reflow:true})
  assert.equal(codeResult.moves.length,1)
  assert.equal(read().snapshot.store[next.frameId].y,codeResult.bounds.h+160)
  pass('Code growth reflows next frame')
  await blocked({frameId:target.frameId,items:[code]},/child-overlap/)
  pass('New item over existing child blocked')
  await blocked({frameId:target.frameId,items:[{...box,x:-10}]},/negative-inset/)
  pass('Left overflow refused')
  await paint()
  await blocked({frameId:target.frameId,items:[{...box,text:'Needs more height '.repeat(10),h:40}]},/possible-text-clip/)
  pass('Clipped text refused')
  const anchor=(await save('frame_create',{name:'Middle',x:8000,y:0,w:400,h:200})).frameId
  for (const [side,x,y] of [['above',8000,-320],['below',8000,360],['leftOf',7600,0],['rightOf',8480,0]]) {
    const args={relative:{anchor,side},create:{name:side,w:320,h:160}}
    const preview=await dry(args)
    assert.deepEqual(preview.bounds,{x,y,w:320,h:160})
    const result=await apply(args)
    assert.deepEqual(result.bounds,preview.bounds)
    await blocked(args,/BLOCKED/)
    pass('Relative '+side+' with occupied destination refusal')
  }
  await paint()
  const top=await save('frame_create',{name:'Top',x:10000,y:0,w:450,h:200})
  const lower=await save('frame_create',{name:'Lower',x:10000,y:232,w:450,h:200})
  assert.deepEqual((await apply({frameId:top.frameId,items:[box]})).moves,[])
  assert.deepEqual((await apply({frameId:lower.frameId,grow:{w:450,h:320}})).moves,[])
  pass('Existing untouched 32px gaps above and below are allowed')
  const left=await save('frame_create',{name:'Left',x:12000,y:0,w:400,h:200})
  await save('frame_create',{name:'Wide',x:12000,y:360,w:1000,h:200})
  await save('frame_create',{name:'Right',x:12600,y:720,w:400,h:200})
  await blocked({frameId:left.frameId,grow:{w:400,h:300},reflow:true},/cross-column/)
  pass('Wide intermediate cannot silently push the next column')
  await save('board_draw',{items:[{type:'text',x:15000,y:0,text:'Legend'},
    {type:'arrow',x:15200,y:20,x2:15400,y2:20}]})
  await paint()
  const create={name:'Check',w:400,h:200}
  await blocked({create,at:{x:15000,y:0}},/obstructed/)
  await blocked({create,at:{x:15180,y:10}},/obstructed/)
  assert.deepEqual((await dry({create,at:{x:18000,y:500}})).issues,[])
  pass('Live measurement distinguishes nearby and distant page text and arrows')
  const before=read()
  await ctx.page.mouse.click(430,365)
  await ctx.page.keyboard.press('r')
  await ctx.page.mouse.move(370,230)
  await ctx.page.mouse.down()
  await ctx.page.mouse.move(480,315,{steps:5})
  await ctx.page.mouse.up()
  await ctx.page.getByText('Unsaved',{exact:false}).first().waitFor()
  await blocked(grow,/unsaved/i)
  assert.deepEqual(read(),before)
  pass('Unsaved panel blocks changes')
})
console.log(checks.length+' checks')
