// Secondary checks prompted by the review. Keep original paired evidence intact.
import {lab,stage,chain,enclose,place,box,rect,overlaps,sequence} from './lab.mjs'
import {manualTodo,todo} from './cases.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
const results={}
await lab(async open=>{
  for(const side of ['before','after']){
    const c=await open('control-'+side)
    await c.call('board_draw',{expectedRevision:1,items:[box('Existing task',0,0,260,130),box('Approved',340,0,260,130)]})
    const doc=c.read().snapshot.store
    const occupied=Object.values(doc).filter(r=>r.typeName==='shape')
    const plan=enclose('New work',chain(['Check','Release']))
    let id
    if(side==='before'){
      // Correct manual v0.9 placement using a read and the returned geometry.
      const {shapes,revision}=await c.call('board_read',{compact:true})
      const y=Math.max(...shapes.map(s=>s.y+s.h))+80
      const f=await c.call('frame_create',{...plan.frame,x:0,y,expectedRevision:revision})
      id=f.frameId
      await c.call('board_draw',{items:plan.items,frameId:id,expectedRevision:f.revision})
    }else{
      const p=place(plan.frame,occupied)
      id=(await stage(c,{...plan,...p},2).commit()).frameId
    }
    const {snapshot,revision}=c.read()
    const frame=rect(snapshot.store[id])
    assert(!occupied.some(s=>overlaps(frame,rect(s))))
    results[side]={frame,writes:revision-2}
  }
  assert.deepEqual(results.before.frame,results.after.frame)
  // Capture the actual MCP calls made in the lab, separately from the
  // candidate's proposed external API. Exclude opening and verification.
  results.operations={}
  for(const side of ['before','after']){
    const ctx=await open('calls-'+side)
    const calls=[]
    const call=ctx.call
    ctx.call=(name,args)=>{calls.push(name);return call(name,args)}
    let frameId
    if(side==='before'){
      const f=await ctx.call('frame_create',{expectedRevision:1,name:'TODO',w:1760,h:624,x:0,y:0})
      frameId=f.frameId
      await ctx.call('board_draw',{frameId,items:manualTodo,expectedRevision:2})
    }else{
      ;({frameId}=await stage(ctx,sequence(todo),1).commit())
    }
    await ctx.call('frame_focus',{frameId})
    await ctx.paint()
    results.operations[side]=calls
  }
  // Compare the two Opus submissions independent of shape and record IDs.
  let ref
  for(const side of ['before','after']){
    const p=JSON.parse(readFileSync(new URL('evidence/opus/'+side+'.json',import.meta.url)))
    const {input}=p.attempts.at(-1)
    const ctx=await open('pilot-'+side)
    const {items,...frame}=input
    const plan=side==='before'?{items,frame}:sequence(input)
    const trial=stage(ctx,plan,1)
    const snapshot=[rect(trial.snapshot.store[trial.frameId]), ...trial.shapes.map(s=>[s.type,s.x,s.y,s.props])]
    if(!ref)ref=snapshot
    else {
      results.identicalGeometryAndProps=isDeepStrictEqual(ref,snapshot)
      results.mismatches=snapshot.flatMap((r,i)=>isDeepStrictEqual(ref[i],r)?[]:[i])
    }
  }
})
console.log(JSON.stringify(results,null,2))
