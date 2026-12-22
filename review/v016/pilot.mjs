// Single prompt, fresh author. Capture a candidate from stdin; never use the live MCP.
import {readFileSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {stage} from './stage.mjs'
const [arm,action]=process.argv.slice(2)
assert(['before','after'].includes(arm))
const dir=resolve('.build/pilot16')
mkdirSync(dir,{recursive:true})
const file=dir+'/'+arm
if(action==='start'){
  writeFileSync(file+'.start',String(Date.now()),{flag:'wx'})
  process.exit(0)
}
const begin=Number(readFileSync(file+'.start','utf8'))
const raw=readFileSync(0,'utf8').trim()
const sample={arm,dispatchMs:begin,receivedMs:Date.now(),inputBytes:Buffer.byteLength(raw)}
try {
  const items=JSON.parse(raw)
  await stage(arm==='after',async open=>{
    const {call,page,read,paint}=await open('pilot')
    const box=(text,x,y,w,h)=>({type:'box',text,x,y,w,h})
    const {frameId,shapeIds:[first]}=await call('board_draw',{expectedRevision:1,
      frame:{name:'Delivery',x:0,y:0,w:560,h:270},
      items:[box('Intake',48,54,190,82),box('Reserved',292,44,206,140)]})
    await paint()
    await page.evaluate(()=>window.spikeEditor.setCamera({x:80,y:140,z:.82}))
    const original=read()
    for(const i of items)if(i.relative?.anchor==='seed')i.relative.anchor=first
    sample.readyMs=Date.now()
    const {shapeIds}=await call('board_draw',{expectedRevision:2,frameId,fit:true,items})
    sample.savedMs=Date.now()
    await paint()
    const data=read()
    assert.equal(data.revision,3)
    assert.equal(shapeIds.length,3)
    assert.equal(Object.keys(data.snapshot.store).length,Object.keys(original.snapshot.store).length+3)
    for(const [id,s] of Object.entries(original.snapshot.store)) if(id!==frameId) assert.deepEqual(data.snapshot.store[id],s)
    const placed=await page.evaluate(ids=>ids.map(id=>{
      const s=window.spikeEditor.getShape(id)
      const el=document.querySelector('.tl-shape[data-shape-id="'+id+'"]')
      const r=el.getBoundingClientRect()
      if(r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight) throw Error('Not visible')
      return [el.textContent.trim(),s.x,s.y,s.props.w,s.props.h]
    }),shapeIds)
    assert.deepEqual(placed,[['Check policy',538,54,240,95],['Queue',538,189,240,85],['Send',818,189,180,85]])
    assert(await page.locator('button.primary').isDisabled())
    sample.correctMs=Date.now()
  })
} finally {
  sample.passed=Boolean(sample.correctMs)
  appendFileSync(file+'.jsonl',JSON.stringify(sample)+'\n')
  console.log(sample)
}
