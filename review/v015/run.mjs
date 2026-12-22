import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { baseline,stage } from './stage.mjs'
import { todo,auth } from '../v010/cases.mjs'
import { inspectPath } from '../v010/lab.mjs'
import { label } from '../../shared/selection.mjs'

const out=resolve(process.argv[2]??'.build/v015')
mkdirSync(out,{recursive:true})
const bytes=x=>Buffer.byteLength(JSON.stringify(x))
const box=(text,x=40,y=40,w=280,h=90)=>({type:'box',text,x,y,w,h})
const code=source=>({type:'code',language:'typescript',filename:'auth.ts',code:source})
const stats={baseline,cases:{}}
const selected=process.argv.slice(3).map(Number)
const source=['export interface Notification {','  id: string','  readAt?: string',
  ...Array.from({length:12},(_,i)=>'  field'+i+'?: string'),'}',''].join('\n')
const find='readAt?: string',replacement='readAt?: Date'
const camera={x:90,y:120,z:0.73}

async function trial(ctx,n,after){
  const {page,read,paint,call,boardId}=ctx
  const version=()=>read().revision, records=()=>read().snapshot.store
  const raw=(name,args)=>call(name,{expectedRevision:version(),...args})
  const add=(name,x,y,w=400,h=180,items=[box(name)])=>raw('board_draw',{frame:{name,x,y,w,h},items,fit:false})
  const log=[]
  async function act(name,args,revision=true){
    const input={boardId,...(revision?{expectedRevision:version()}:{}),...args}
    const start=performance.now()
    let result
    try { result=await call(name,input) }
    catch(e){
      log.push({name,input:bytes(input),refused:true,ms:+(performance.now()-start).toFixed(2)})
      throw e
    }
    log.push({name,input:bytes(input),output:bytes(result),ms:+(performance.now()-start).toFixed(2)})
    return result
  }
  const spike=(op,args)=>act('spike',{op,...args})
  const snap=async (suffix='')=>{
    await paint()
    const file=n+'-'+(after?'after':'before')+suffix+'.png'
    await page.locator('.canvas').screenshot({path:resolve(out,file),animations:'disabled'})
    return file
  }
  const clear=async()=>{
    await call('board_activity',{state:'clear'})
    await page.evaluate(()=>{document.querySelector('.presence-layer').style.visibility='hidden'})
  }
  let before
  async function begin(view=camera){
    await paint()
    if(n!==8) await clear()
    await page.evaluate(c=>window.spikeEditor.setCamera(c),view)
    before=read()
  }
  const same=(except=[])=>{
    const result=records()
    for(const [id,s] of Object.entries(before.snapshot.store)) if(!except.includes(id)) assert.deepEqual(result[id],s)
  }
  const details={}
  let file,expected=1
  if([1,2,5].includes(n)){
    const items=n===1?[box('Short',40,40,160),box('This text is too long for the small box',180,80,140,42),
      box('Outside frame',40,166,260,70)]:[box('Versioned payloads',40,40,320,n===5?90:175)]
    const a=await add('2b · Extension',0,0,420,180,items)
    const b=await add('2c · Payloads',0,200,420,180,[box('Check the version')])
    const c=await add('Other column',610,0)
    await begin()
    const ids=[a.frameId,b.frameId]
    if(n===1){
      expected=0
      if(after){
        const report=await spike('inspect')
        details.issues=report.issues.map(i=>i.kind).sort()
        assert.deepEqual(details.issues,['frame-gap','outside','overlap','possible-text-clip'])
      }else{
        const r=await act('board_read',{compact:true},false)
        assert(!r.issues)
        details.shapes=r.shapes.length
      }
      assert.deepEqual(read(),before)
    }else if(n===2){
      if(after){
        const plan=await spike('repair')
        assert.deepEqual(plan.remaining,[])
        const again=await raw('spike',{op:'repair'})
        assert(again.unchanged)
        await assert.rejects(raw('spike',{op:'repair',expectedRevision:before.revision}),/conflict/i)
      }else{
        // v0.14 already supports the same result with known geometry + reflow.
        const r=await act('board_read',{compact:true},false)
        const s=r.shapes.find(s=>s.id===a.shapeIds[0])
        await act('frame_update',{frameId:a.frameId,h:s.y+s.h+40,reflow:true})
      }
      assert.equal(records()[a.frameId].props.h,255)
      assert.equal(records()[b.frameId].y,415)
      same(ids)
      details.gap=160
      if(after){
        await paint()
        const locked=read().snapshot
        locked.store[b.frameId].isLocked=true
        locked.store[b.frameId].y=200
        const old=read().snapshot
        file=await snap()
        await raw('board_update',{snapshot:locked})
        const blocked=read()
        await assert.rejects(raw('spike',{op:'repair'}),/Locked/)
        assert.deepEqual(read(),blocked)
        await raw('board_update',{snapshot:old})
        expected+=2
        details.controlWrites=2
      }
    }else{
      expected=0
      if(after){
        const {moves}=await spike('preview')
        assert.equal(moves[0].y,340)
        assert.equal(await page.locator('[data-ghost]').count(),1)
        file=await snap()
        await page.getByText('Dismiss',{exact:true}).click()
        assert.equal(await page.locator('[data-ghost]').count(),0)
        assert.deepEqual(read(),before)
        await raw('spike',{op:'preview'})
        await page.getByText('Apply locally',{exact:true}).click()
        const y=()=>page.evaluate(id=>window.spikeEditor.getShape(id).y,b.frameId)
        assert.equal(await y(),340)
        await page.getByText('Unsaved',{exact:false}).first().waitFor()
        await assert.rejects(raw('spike',{op:'repair'}),/unsaved/i)
        await page.evaluate(()=>window.spikeEditor.undo())
        assert.equal(await y(),200)
        details.localUndo=true
      }else{
        const r=await act('board_layout',{mode:'space-frames',shapeIds:ids,dryRun:true})
        assert.equal(r.updates.find(m=>m.id===b.frameId).y,340)
        assert.equal(await page.locator('[data-ghost]').count(),0)
      }
      assert.deepEqual(read(),before)
    }
    assert.deepEqual(records()[c.frameId],before.snapshot.store[c.frameId])
  }
  if(n===3){
    const a=await add('Access',0,0,550,240,[box('Check credentials',40,40,200),box('Existing policy',280,40,220)])
    await begin({x:80,y:200,z:0.88})
    const item=code('export const retries = 3')
    if(after) await spike('relative',{shapeId:a.shapeIds[0],item})
    else{
      const {shapes}=await act('board_read',{frameId:a.frameId},false)
      const x=Math.max(...shapes.map(s=>s.x+s.w))+40
      await act('board_draw',{frameId:a.frameId,fit:true,items:[{...item,x,y:40}]})
    }
    const s=Object.values(records()).find(s=>s.meta?.whiteboardCode)
    assert.equal(s.x,540)
    assert.equal(s.y,40)
    assert.equal(records()[a.frameId].props.w,s.x+s.props.w+40)
    same([a.frameId]);details.placedAt=s.x
  }
  if(n===4){
    const {frame,...diagram}=auth
    const {frameId}=await raw('board_diagram',{frame,diagram})
    const node=k=>Object.values(records()).find(s=>s.meta?.whiteboardNode===k)
    const fail=node('failure')
    const {shapeIds}=await raw('board_draw',{frameId,items:[
      {type:'notes',x:fail.x,y:fail.y+240,rows:[['Verify lockout policy']]},
      {...code('export const retries = 3'),x:fail.x+400,y:fail.y+400}]})
    const snapshot=read().snapshot
    snapshot.store[shapeIds[0]].isLocked=true
    await raw('board_update',{snapshot})
    await begin({x:120,y:110,z:0.48})
    const patch={addNodes:{lock:'Lock account'},addEdges:[['failure','lock','Three attempts']]}
    if(after){
      await assert.rejects(raw('spike',{op:'mixed',frameId,patch:{removeNodes:[shapeIds[0]]}}),/Protected/)
      await spike('mixed',{frameId,patch})
      same([frameId])
      const link=Object.values(records()).find(b=>b.toId===node('lock').id)
      assert(link)
      await paint()
      details.path=await inspectPath(page,link.fromId,fail.id,node('lock').id,shapeIds)
      assert.equal(details.path.hits,0)
      assert.equal(Object.values(records()).filter(b=>b.fromId===link.fromId).length,2)
    }else{
      await assert.rejects(act('board_diagram',{frameId,patch}),/only unrotated cards/)
      assert.deepEqual(read(),before)
      details.refused=true;expected=0
    }
  }
  if(n===6){
    const a=await add('Producer',0,0,400,360),b=await add('Consumer',480,0)
    const c=await add('Retry',0,550),d=await add('Metrics',480,550)
    await begin({x:120,y:95,z:0.8})
    if(after) await spike('columns',{columns:[[a.frameId,c.frameId],[b.frameId,d.frameId]]})
    else {
      for(const col of [[a,c],[b,d]]) await act('board_layout',{mode:'column',shapeIds:col.map(f=>f.frameId)})
      expected=2
    }
    details.secondRow=[c,d].map(f=>records()[f.frameId].y)
    assert.deepEqual(details.secondRow,[520,340])
    assert.deepEqual([a,b,c,d].map(f=>records()[f.frameId].x),[0,480,0,480])
    same([a,b,c,d].map(f=>f.frameId))
  }
  if(n===7){
    const a=await add('Notifications',0,0,500,620,[{...code(source),x:40,y:40}])
    const shapeId=a.shapeIds[0]
    await begin({x:260,y:75,z:0.96})
    if(after){
      for(const find of ['field','missing']) await assert.rejects(raw('spike',{op:'replace',shapeId,find,replacement}),/one exact match/)
      assert.deepEqual(read(),before)
      await spike('replace',{shapeId,find,replacement})
    }else{
      const result=await act('board_read',{shapeIds:[shapeId]},false)
      const old=result.shapes[0].code??result.shapes[0].text
      await act('board_edit',{changes:[{shapeId,code:old.replace(find,replacement)}]})
    }
    assert.equal(label(records()[shapeId]),source.replace(find,replacement))
    assert.deepEqual(records()[shapeId].meta,before.snapshot.store[shapeId].meta)
    same([shapeId])
  }
  if(n===8){
    expected=0
    const a=await add('Summary',0,0), b=await add('Delivery',1900,0)
    await begin()
    const view=()=>page.evaluate(()=>window.spikeEditor.getCamera())
    const start=await view()
    const activity=()=>act('board_read',{frameId:b.frameId},false)
    await activity()
    await page.getByText('Jump to agent').waitFor()
    assert.deepEqual(await view(),start)
    if(after){
      await page.getByText('Follow agent · Off').click()
      await page.locator('.presence-box').waitFor()
      assert.notDeepEqual(await view(),start)
      await page.getByText(/Reviewing section · Delivery/).waitFor()
      file=await snap()
      await page.getByText('Follow agent · On').click()
      const stop=await view()
      await call('board_read',{frameId:a.frameId})
      await page.getByText('Jump to agent').waitFor()
      assert.deepEqual(await view(),stop)
    }else file=await snap()
    await call('board_activity',{state:'clear'})
    await page.locator('.presence-chip').waitFor({state:'detached'})
    assert.deepEqual(read(),before)
    details.follow=after
  }
  if(n===9){
    const {frame,...diagram}=todo
    const {frameId}=await raw('board_diagram',{frame,diagram})
    const phase={name:'Delete',messages:[['App','API','DELETE /tasks/42'],['API','App','204',true]],notes:['Remove task','Delete by ID']}
    await begin({x:100,y:155,z:0.54})
    const children=()=>Object.values(records()).filter(s=>s.parentId===frameId)
    const ids=children().map(s=>s.id)
    if(after){
      await assert.rejects(raw('spike',{op:'append',frameId,phase:{...phase,messages:[['App','API','W'.repeat(100)]]}}),/Lane or prefix changed/)
      assert.deepEqual(read(),before)
      await spike('append',{frameId,phase})
      assert.equal(children().length,ids.length+5)
      assert(ids.every(id=>records()[id]))
      assert.equal(records()[frameId].props.h-before.snapshot.store[frameId].props.h,224)
      same([frameId,...children().filter(s=>s.props.dash==='dotted').map(s=>s.id)])
      details.preserved=ids.length
      details.metadataBytes=bytes(records()[frameId].meta.sequenceTrial)
    }else{
      await assert.rejects(act('board_diagram',{frameId,patch:{phase}}),/invalid|unrecognized/i)
      expected=0;details.refused=true
      assert.deepEqual(read(),before)
    }
  }
  await paint()
  assert.equal(version()-before.revision,expected)
  file??=await snap()
  if(expected){
    await page.reload()
    await page.locator('.tl-canvas').first().waitFor()
    await paint()
    const ids=await page.evaluate(()=>window.spikeEditor.getCurrentPageShapes().map(s=>s.id))
    assert.deepEqual(ids.sort(),Object.values(records()).filter(s=>s.typeName==='shape').map(s=>s.id).sort())
    assert(await page.locator('button.primary').isDisabled())
  }
  if(after && n===5) {
    await page.reload()
    await page.locator('.tl-canvas').first().waitFor()
    await paint()
    await raw('spike',{op:'preview'})
    const first=Object.values(records()).find(s=>s.type==='frame')
    await raw('frame_update',{frameId:first.id,name:'Newer revision'})
    await paint()
    await page.getByText(/Preview closed because/).waitFor()
    assert.equal(await page.locator('[data-ghost]').count(),0)
    assert.equal(await page.getByText('Apply locally',{exact:true}).count(),0)
    assert(await page.locator('button.primary').isDisabled())
    details.staleRejected=true
  }
  if(after && n===9) {
    const change=Object.values(records()).find(s=>s.type==='note')
    await raw('board_move',{shapeIds:[change.id],dx:4,dy:0})
    const manual=read()
    await assert.rejects(raw('spike',{op:'append',frameId:change.parentId,phase:{}}),/manual sequence change/)
    assert.deepEqual(read(),manual)
    details.manualRefused=true
  }
  return {file,writes:expected-(details.controlWrites??0),log,...details}
}
for(const after of [false,true]) await stage(after,async open=>{
  for(let n=1;n<=9;n++){
    if(selected.length && !selected.includes(n)) continue
    console.log(n,after?'candidate':'baseline')
    const result=await trial(await open('case'+n),n,after)
    ;(stats.cases[n]??={})[after?'after':'before']=result
    console.log(result)
  }
})
writeFileSync(resolve(out,'results.json'),JSON.stringify(stats,null,2))
