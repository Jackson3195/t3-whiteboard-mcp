// These are counterexamples, separate from the success fixtures. Record the
// outcome even when a prototype fails a proposed production safety gate.
import { stage } from './stage.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { todo } from '../v010/cases.mjs'
const out=resolve(process.argv[2]??'.build/v015')
mkdirSync(out,{recursive:true})
const runs={}
const card=(x=40,y=40)=>({type:'box',text:'Verify delivery',w:220,h:100,x,y})
for(const guarded of [false,true]) {
const result=runs[guarded?'guarded':'original']={}
await stage(true,async open=>{
  const setup=async name=>{
    const ctx=await open(name)
    const act=(tool,args)=>ctx.call(tool,{expectedRevision:ctx.read().revision,...args})
    const add=(name,x,y,w,h,items)=>act('board_draw',{frame:{name,x,y,w,h},items,fit:false})
    const spike=(op,args)=>act('spike',{op,...args})
    return {...ctx,act,add,spike}
  }
  {
    const {add,spike,read,paint}=await setup('adjacent')
    await add('Left',0,0,300,200,[card(220)])
    const right=await add('Right',380,0,300,200,[card()])
    await paint()
    const before=read()
    try {
      const r=await spike('repair')
      const y=read().snapshot.store[right.frameId].y
      result.adjacent={otherColumnMoved:y!==0,y,remaining:r.remaining}
    }catch(e){
      assert.deepEqual(read(),before)
      result.adjacent={refused:e.message}
    }
  }
  {
    const {add,spike,read,paint}=await setup('residual')
    await add('Cards',0,0,500,220,[card(),card(140)])
    await paint()
    const before=read()
    const r=await spike('repair')
    assert.deepEqual(read(),before)
    result.overlap={noWrite:!!r.unchanged,issues:r.remaining.map(i=>i.kind)}
  }
  {
    const {add,spike,read,paint}=await setup('lines')
    const {shapeIds:[shapeId]}=await add('Snippet',0,0,550,300,[{type:'code',x:40,y:40,language:'typescript',
      code:'const x = 1\nreturn x',highlightLines:[2]}])
    await paint()
    const change=()=>spike('replace',{shapeId,find:'const x',replacement:'// count\nconst x'})
    if(guarded){
      const before=read()
      await assert.rejects(change(),/Remap highlights/)
      assert.deepEqual(read(),before)
      await spike('replace',{shapeId,find:'x = 1',replacement:'x = 2'})
      result.lineShift={refused:true,sameLineAccepted:true}
    }else{
      await change()
      result.lineShift={returnLine:3,highlight:read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines}
    }
  }
  {
    const {act,spike,read,paint,page}=await setup('roundtrip')
    const {frame,...diagram}=todo
    const {frameId}=await act('board_diagram',{frame,diagram})
    await paint()
    await page.evaluate(id=>window.spikeEditor.updateShape({id,type:'frame',props:{name:'New name'}}),frameId)
    await page.locator('button.primary').click()
    await page.getByText('· v3',{exact:true}).waitFor()
    const before=read()
    try{
      const r=await spike('append',{frameId,phase:{name:'Delete',messages:[['App','API','DELETE']]}})
      result.afterEditorSave={added:r.added.length}
    }catch(e){
      assert.deepEqual(read(),before)
      result.afterEditorSave={refused:e.message}
    }
  }
  {
    const {add,act,spike,read,paint}=await setup('side')
    await add('A',0,0,420,180,[card()])
    const b=await add('B',500,0,400,180,[card()])
    await act('board_move',{shapeIds:[b.frameId],dx:-90,dy:0})
    await paint()
    const before=read()
    if(guarded){
      await assert.rejects(spike('repair'),/Ambiguous stack/)
      assert.deepEqual(read(),before)
    }else await spike('repair')
    result.sideOverlap={y:read().snapshot.store[b.frameId].y}
    assert.equal(result.sideOverlap.y,guarded?0:340)
  }
  {
    const {add,spike,read,paint}=await setup('reflow')
    const a=await add('Upper',0,0,900,240,[card()])
    const b=await add('Lower',0,400,400,180,[card()])
    await paint()
    const before=read()
    const place=reflow=>spike('relative',{shapeId:a.shapeIds[0],item:{type:'code',language:'typescript',code:'x\n'.repeat(15)+'y'},reflow})
    if(guarded){
      await assert.rejects(place(),/frame-overlap/)
      assert.deepEqual(read(),before)
    }else await place()
    result.lowerY=read().snapshot.store[b.frameId].y
    assert.equal(result.lowerY,guarded?400:708)
    if(guarded){
      await place(true)
      assert.equal(read().snapshot.store[b.frameId].y,708)
    }
  }
  {
    const {add,spike,read,paint}=await setup('connector')
    const a=await add('A',0,0,1260,250,[{type:'code',language:'typescript',code:'const n = 3',x:40,y:40},
      {...card(520),key:'a'},{...card(920),key:'b'},{type:'connector',from:'a',to:'b'}])
    await paint()
    const before=read()
    const change=()=>spike('replace',{shapeId:a.shapeIds[0],find:'3',replacement:'4'})
    if(guarded) await change()
    else await assert.rejects(change(),/Unsupported child/)
    result.editedWithConnector=before.revision!==read().revision
    assert.equal(result.editedWithConnector,guarded)
  }
  {
    const {add,call,page,paint,read}=await setup('camera')
    const a=await add('Local',0,0,400,180,[card()])
    const b=await add('Target',1900,0,400,180,[card()])
    await paint()
    await call('board_read',{frameId:b.frameId})
    await page.getByText('Follow agent · Off').click()
    await page.locator('.presence-box').waitFor()
    await page.evaluate(()=>window.spikeEditor.setCamera({x:0,y:0,z:1}))
    await page.getByText('Jump to agent').waitFor()
    if(guarded) await page.getByText('Follow agent · Off').waitFor()
    const camera=()=>page.evaluate(()=>window.spikeEditor.getCamera())
    const manual=await camera()
    const revision=read().revision
    await page.evaluate(id=>window.spikeEditor.updateShape({id,type:'frame',x:10}),a.frameId)
    await page.locator('button.primary').click()
    await page.getByText('· v'+(revision+1),{exact:true}).waitFor()
    await paint()
    result.cameraKept=(await camera()).x===manual.x
    assert.equal(result.cameraKept,guarded)
  }
  {
    const {add,spike,page,paint}=await setup('switchpage')
    await add('A',0,0,400,180,[card()])
    await add('B',0,200,400,180,[card()])
    await paint()
    await spike('preview')
    await page.evaluate(()=>{
      const e=window.spikeEditor
      e.createPage({name:'New'})
      e.setCurrentPage(e.getPages().at(-1).id)
    })
    await paint()
    if(guarded) await page.getByText(/Preview closed because/).waitFor()
    result.ghostsAfterSwitch=await page.locator('[data-ghost]').count()
    assert.equal(result.ghostsAfterSwitch,guarded?0:1)
  }
},{guarded})
if(guarded) assert.match(result.adjacent.refused,/New column conflict/)
}
console.log(runs)
writeFileSync(resolve(out,'limits.json'),JSON.stringify(runs,null,2))
