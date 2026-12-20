import { auth, todo, manualTodo } from "./cases.mjs"
import { trial, visibility, preflight, flow, place, overlaps, bind, inspectPath, sequence, lab, stage, box, arrow, chain, enclose, rect, labels, bytes } from './lab.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fitRows } from '../../skills/whiteboard-drawing/scripts/fit-rows.mjs'
const root=resolve(process.env.SPIKE_OUT||'review/v010/evidence')
mkdirSync(root,{recursive:true})
const steps=['Draft task','Save task','Show task']
const manual=[box('Draft task',40,40),box('Save task',340,40),box('Show task',640,40),
  arrow(248,80,332,80),arrow(548,80,632,80)]
const first=+(process.argv[3]||1)
const results=first===1?{}:JSON.parse(readFileSync(root+'/results.json'))
let baseline
const end=+(process.argv[2]||11)
await lab(async open=>{
  async function pair(id,run,check){
    if(id>end||id<first)return
    const rows={}
    for(const side of ['before','after']){
      const ctx=await open(id+'-'+side)
      const data=await run(ctx,side==='after')
      if(id!==11)await ctx.paint()
      if(id<=9)await ctx.page.screenshot({path:root+'/'+id+'-'+side+'.png'})
      rows[side]=data
    }
    check(rows.before,rows.after)
    console.log(id,JSON.stringify(rows).slice(0,460))
    results[id]=rows
    writeFileSync(root+'/results.json',JSON.stringify(results,null,2)+'\n')
  }
  await pair(1,async(ctx,after)=>{
    const input=after?{steps}:{items:manual}
    const result=after?await stage(ctx,{items:chain(input.steps)},1).commit():
      await ctx.call('board_draw',{expectedRevision:1,...input})
    const records=ctx.read().snapshot.store
    const shapes=result.shapeIds.map(id=>records[id])
    assert.equal(shapes.length,5)
    assert.deepEqual(shapes.map(({x,y,props})=>[x,y,props.end?.x]),manual.map(i=>[i.x,i.y,i.x2-i.x||undefined]))
    const compact=await ctx.call('board_read',{compact:true})
    return {inputBytes:bytes(input),calls:1,labels:compact.shapes.map(s=>s.text).filter(Boolean),arrows:shapes.filter(s=>s.type==='arrow').length}
  },(a,b)=>{ assert.deepEqual(a.labels,steps);assert.deepEqual(a.labels,b.labels);assert.equal(b.arrows,2);assert(b.inputBytes<a.inputBytes) })

  await pair(2,async(ctx,after)=>{
    const name='Task lifecycle'
    let frameId
    if(after){
      const bad=chain(steps);bad[4].x2=bad[4].x
      assert.throws(()=>stage(ctx,enclose(name,bad),1),/endpoints/)
      assert.equal(ctx.read().revision,1)
      ;({frameId}=await stage(ctx,enclose(name,chain(steps)),1).commit())
    }else{
      const f=await ctx.call('frame_create',{name,x:0,y:0,w:880,h:160,expectedRevision:1})
      frameId=f.frameId
      await ctx.call('board_draw',{frameId,items:manual,expectedRevision:2})
    }
    const {snapshot,revision}=ctx.read()
    const children=Object.values(snapshot.store).filter(s=>s.parentId===frameId)
    assert.equal(children.length,5)
    return {writes:revision-1,frame:rect(snapshot.store[frameId]),children:children.length}
  },(a,b)=>{assert.deepEqual(a.frame,b.frame);assert.equal(b.writes,1);assert.equal(a.writes,2)})

  const rows={columns:[{width:340},{width:280,color:'green'}],arrows:true,rows:[
    ['The team agreed to meet after lunch.\n\nCheck every attendee and preserve the booking reference.','Move the review to 14:00.'],
    ['Task import','Keep the full identifier.\n'+'schedule-id-'.repeat(6)]]}
  await pair(3,async(ctx,after)=>{
    const start=performance.now()
    const {frame,items}=await fitRows(rows)
    const fitMs=Math.round(performance.now()-start)
    let frameId
    if(after){
      ;({frameId}=await stage(ctx,{items,frame:{name:'Review',...frame}},1).commit())
    }else{
      ;({frameId}=await ctx.call('frame_create',{name:'Review',x:0,y:0,...frame,expectedRevision:1}))
      await ctx.call('board_draw',{frameId,items,expectedRevision:2})
    }
    await ctx.call('frame_focus',{frameId})
    await ctx.paint()
    const text=await labels(ctx.page)
    assert.equal(text.length,4)
    assert.ok(text.every(t=>t.margin>=0))
    assert.deepEqual(text.map(t=>t.text.replace(/\s/g,'' )).sort(),rows.rows.flat().map(t=>t.replace(/\s/g,'')).sort())
    return {fitMs,minMargin:Math.min(...text.map(t=>t.margin)),writes:ctx.read().revision-1,frame,
      bytesToSpecify:after?bytes(rows):bytes({frame,items})}
  },(a,b)=>{assert.deepEqual(a.frame,b.frame);assert.equal(b.writes,1)})
  await pair(4,async(ctx,after)=>{
    const items=chain(['Draft task','Save task'])
    const {shapeIds}=after?await stage(ctx,{items,decorate:([a,b,e],r)=>bind(r,e,a,b)},1).commit():
      await ctx.call('board_draw',{expectedRevision:1,items})
    await ctx.paint()
    const [from,to,id]=shapeIds
    const before=await inspectPath(ctx.page,id,from,to)
    await ctx.call('board_move',{expectedRevision:2,shapeIds:[to],dx:0,dy:110})
    await ctx.paint()
    const moved=await inspectPath(ctx.page,id,from,to)
    let layout='ok'
    try { await ctx.call('board_layout',{shapeIds,mode:'flow-right',expectedRevision:3,dryRun:true}) }
    catch(e){layout=e.message.split(' of shape:')[0]}
    await ctx.page.reload()
    await ctx.page.locator('.tl-canvas').first().waitFor()
    await ctx.paint()
    const reloaded=await inspectPath(ctx.page,id,from,to)
    return {before,moved,reloaded,layout,bindings:(await ctx.call('board_read',{compact:true})).bindings.length}
  },(a,b)=>{assert(a.moved.endGap>45);assert.equal(b.bindings,2);assert.equal(b.layout,'ok')
    assert.ok(b.moved.endGap<25&&b.reloaded.endGap<25)})

  await pair(5,async(ctx,after)=>{
    let result
    if(!after){
      const {frameId}=await ctx.call('frame_create',{expectedRevision:1,name:'TODO',x:0,y:0,w:1760,h:624})
      result={frameId,...await ctx.call('board_draw',{expectedRevision:2,frameId,items:manualTodo})}
    }else{
      const missing=structuredClone(todo)
      missing.phases[0].notes[0]=null
      const sparse=stage(ctx,sequence(missing),1)
      const first=sparse.shapes.find(s=>s.type==='note')
      assert.equal(first.x,1520);assert.equal(first.props.color,'yellow')
      result=await stage(ctx,sequence(todo),1).commit()
    }
    await ctx.call('frame_focus',{frameId:result.frameId})
    const doc=ctx.read().snapshot.store
    const shapes=result.shapeIds.map(id=>doc[id])
    const fingerprint=shapes.map(s=>[s.type,s.x,s.y,s.props])
    if(!after)baseline=fingerprint
    else assert.deepEqual(fingerprint,baseline)
    const notes=shapes.filter(s=>s.type==='note')
    const centers=shapes.filter(s=>s.type==='geo'&&s.props.color==='violet').map(s=>s.y+s.props.h/2)
    return {shapes:shapes.length,centers,notes:notes.map(n=>n.y+100),frame:rect(doc[result.frameId]),writes:result.revision-1}
  },(a,b)=>{assert.equal(b.shapes,20);assert.deepEqual(a.frame,b.frame);assert.deepEqual(b.notes,b.centers.flatMap(c=>[c,c]))})
  await pair(6,async(ctx,after)=>{
    let result,layout='ranked without back edge'
    if(after){
      assert.throws(()=>flow({...auth,edges:[['login','unknown']]}),/Invalid edge/)
      const bad=await open('6-control')
      await stage(bad,flow(auth,false),1).commit()
      await bad.page.getByText(/Unsaved/).first().waitFor()
      await bad.page.screenshot({path:root+'/6-initial.png'})
      ctx=await open('6-after')
      result=await stage(ctx,flow(auth),1).commit()
      await ctx.call('frame_focus',{frameId:result.frameId})
    }else{
      const items=[box('Enter credentials',205,50,230),box('Valid?',205,290,230),
        box('Open dashboard',45,530,230),box('Show error',365,530,230),
        arrow(320,138,320,282),arrow(280,378,160,522,'Yes'),arrow(360,378,480,522,'No'),arrow(490,522,419,138,'Retry')]
      result=await ctx.call('board_draw',{expectedRevision:1,items})
      try {await ctx.call('board_layout',{shapeIds:result.shapeIds,mode:'flow-down',expectedRevision:2})}
      catch(e){layout=e.message}
    }
    await ctx.paint()
    const ids=Object.keys(auth.nodes),cards=result.shapeIds.slice(0,4),paths=[]
    for(const [i,[a,b]] of auth.edges.entries()){
      const src=cards[ids.indexOf(a)],dst=cards[ids.indexOf(b)]
      paths.push(await inspectPath(ctx.page,result.shapeIds[i+4],src,dst,cards.filter(c=>c!==src&&c!==dst)))
    }
    const data=await ctx.call('board_read',{compact:true})
    const records=ctx.read().snapshot.store
    assert(await ctx.page.getByRole('button',{name:'Save',exact:true}).isDisabled())
    return {layout,paths,bindings:data.bindings.length,decision:records[cards[1]].props.geo,
      texts:data.shapes.map(s=>s.text).filter(Boolean).sort()}
  },(a,b)=>{assert.match(a.layout,/acyclic/);assert.deepEqual(a.texts,b.texts);assert.equal(b.bindings,8);assert.equal(b.decision,'diamond');assert(b.paths.every(p=>!p.hits))})

  await pair(7,async(ctx,after)=>{
    const obstacles=[box('Existing task',0,0,260,130),box('Approved',340,0,260,130)]
    const old=await ctx.call('board_draw',{expectedRevision:1,items:obstacles})
    const before=old.shapeIds.map(id=>ctx.read().snapshot.store[id])
    const input=enclose('New work',chain(['Check','Release']))
    const area=after?place(input.frame,before):{x:0,y:0}
    assert(area)
    const {frameId}=await stage(ctx,{...input,...area},2).commit()
    const records=ctx.read().snapshot.store
    assert.deepEqual(before,old.shapeIds.map(id=>records[id]))
    assert.throws(()=>place(input.frame,[{...before[0],rotation:0.2}]),/measured/)
    const frame=rect(records[frameId])
    await ctx.page.reload()
    await ctx.page.locator('.tl-canvas').first().waitFor()
    return {frame,intersections:obstacles.filter(o=>overlaps(frame,o)).length,originalsPreserved:true}
  },(a,b)=>{assert.equal(a.intersections,2);assert.equal(b.intersections,0)})
  await pair(8,async(ctx,after)=>{
    await ctx.call('board_draw',{expectedRevision:1,items:[box('Current work',0,0)]})
    await ctx.paint()
    const {frameId}=await stage(ctx,{...sequence(todo),x:4500},2).commit()
    await ctx.paint()
    const initial=await visibility(ctx.page)
    if(!after)await ctx.page.screenshot({path:root+'/8-unfocused.png'})
    // Same underlying command for both. "after" simulates automatic invocation
    // and a camera correction via Playwright in lieu of a new panel command.
    await ctx.call('frame_focus',{frameId})
    await ctx.paint()
    const focused=await visibility(ctx.page)
    if(after && focused.coveredByPalette){
      await ctx.page.mouse.move(55,404)
      await ctx.page.keyboard.down('Control')
      await ctx.page.mouse.wheel(0,18)
      await ctx.page.waitForTimeout(90)
      await ctx.page.mouse.wheel(0,14)
      await ctx.page.keyboard.up('Control')
      await ctx.page.waitForTimeout(350)
    }
    const final=await visibility(ctx.page)
    await ctx.page.mouse.move(220,125)
    await ctx.page.mouse.down()
    try{await assert.rejects(ctx.call('frame_focus',{frameId}),/busy/)}
    finally{await ctx.page.mouse.up()}
    assert.equal(ctx.read().revision,3)
    return {initial,focused,final,manualRequests:after?0:1,busy:'rejected'}
  },(a,b)=>{assert.equal(a.initial.inView,0);assert.equal(b.focused.inView,6);assert.deepEqual(b.final,{inView:6,coveredByPalette:0})})

  const broken={frame:{name:'Review',w:760,h:400},items:[
    box('The calendar still shows the original time. Move the workshop and notify attendees. Keep the booking reference.',40,60,220,80),
    box('Check',330,165,220,100),box('Confirm',510,228,220,100),arrow(268,100,674,108)]}
  await pair(9,async(ctx,after)=>{
    if(!after){
      const {frameId}=await ctx.call('frame_create',{name:'Review',x:0,y:0,w:760,h:400,expectedRevision:1})
      await ctx.call('board_draw',{expectedRevision:2,frameId,items:broken.items})
      await ctx.paint()
      const text=await labels(ctx.page)
      const clipped=text.filter(t=>t.margin<0).length
      assert.equal(clipped,1)
      return {clipped,warnings:[],writes:ctx.read().revision-1}
    }
    const warnings=await preflight(broken)
    if(!warnings.length)await stage(ctx,broken,1).commit()
    const clean=await preflight(enclose('Good',chain(steps)))
    assert.deepEqual(clean,[])
    return {warnings,clean,writes:ctx.read().revision-1}
  },(a,b)=>{assert.equal(b.writes,0);assert.deepEqual(b.warnings,['possible-text-clip','overlap','unresolved-connector'])})
  await pair(10,async(ctx,after)=>{
    const files=after?['review/v010/quick-guide.md']:['skills/whiteboard-drawing/SKILL.md','skills/whiteboard-drawing/references/layouts.md']
    const guide=files.map(f=>readFileSync(f,'utf8')).join('\n')
    for(const token of ['board_list','revision','unsaved'])assert.ok(guide.includes(token))
    const input=after?todo:{name:'TODO',w:1760,h:624,items:manualTodo}
    const {texts}=await trial(ctx,after?'after':'before',input)
    if(!after)baseline=texts
    else assert.deepEqual(texts,baseline)
    return {guideBytes:Buffer.byteLength(guide),textCount:texts.length,files:files.length}
  },(a,b)=>assert.ok(b.guideBytes<a.guideBytes))

  // Ten warm trials per route, each in a fresh open panel, sequential.
  await pair(11,async(_,after)=>{
    const side=after?'after':'before'
    const input=after?todo:{name:'TODO',w:1760,h:624,items:manualTodo}
    const times=[]
    let sample
    for(let i=0;i<=10;i++){
      const ctx=await open('bench-'+side+i)
      const {ms,texts,...fixed}=await trial(ctx,side,input)
      assert.deepEqual(texts,baseline??=texts)
      if(i)times.push(ms)
      sample=fixed
    }
    const ordered=times.toSorted((a,b)=>a-b)
    return {...sample,times,medianMs:+((ordered[4]+ordered[5])/2).toFixed(2)}
  },(a,b)=>assert.equal(b.writes,1))
  // next
})
