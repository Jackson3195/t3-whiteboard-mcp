import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {stage,baseline} from './stage.mjs'
import {label} from '../../shared/selection.mjs'

const output=resolve(process.argv[2]??'.build/v016')
mkdirSync(output,{recursive:true})
const bytes=o=>Buffer.byteLength(JSON.stringify(o))
const box=(text,x=40,y=40,w=200,h=90)=>({type:'box',x,y,w,h,text})
const code={type:'code',language:'typescript',filename:'auth.ts',code:'const tries = 3\nretry(tries)'}
const names=['Lane batch','Independent columns','Source highlights','Content preview','Compact delta','Verified placement']
const results={baseline,cases:[]}
const stats=values=>{
  const sorted=values.slice().sort((a,b)=>a-b)
  const p=q=>+sorted[Math.ceil(q*sorted.length)-1].toFixed(2)
  return {median:p(.5),p95:p(.95)}
}
async function trial(ctx,n,after) {
  const {page,paint,call,read,boardId}=ctx
  const rev=()=>read().revision, records=()=>read().snapshot.store
  const raw=(name,args)=>call(name,{expectedRevision:rev(),...args})
  const add=(name,x,y,w,h,items)=>raw('board_draw',{frame:{name,x,y,w,h},items,fit:false})
  const result={calls:[]}
  const record=async(name,args,write=true)=>{
    const input={boardId,...(write?{expectedRevision:rev()}:{}),...args}
    const log={name,input:bytes(input)}
    result.calls.push(log)
    try {
      const data=await call(name,input)
      log.output=bytes(data)
      return data
    } catch(e) {log.refused=true;throw e}
  }
  const control=async (name,args,re)=>{
    const start=read()
    await assert.rejects(raw(name,args),re)
    assert.deepEqual(read(),start)
  }
  const clean=async()=>{
    await paint()
    await page.evaluate(()=>{document.querySelector('.presence-layer').style.visibility='hidden'})
  }
  let saved
  async function start(){
    await clean()
    saved=read()
  }
  async function snap(x,y,z){
    await clean()
    await page.evaluate(c=>window.spikeEditor.setCamera(c),{x,y,z})
    const file=n+'-'+(after?'after':'before')+'.png'
    await page.locator('.canvas').screenshot({path:resolve(output,file),animations:'disabled'})
    result.file=file
  }
  function same(...except) {
    const now=records()
    for(const [id,s] of Object.entries(saved.snapshot.store)) if(!except.includes(id)) assert.deepEqual(now[id],s)
  }
  let writes=0
  if(n===1) {
    const a=await add('Delivery policy',0,0,540,220,[box('Send event'),box('Existing policy',280,40,220)])
    const anchor=a.shapeIds[0]
    const items=[{...code,relative:{anchor,side:'rightOf'}},
      {type:'box',w:340,h:90,text:'When retries run out',relative:{anchor:'@1',side:'below'}},
      {type:'notes',rows:[['Log the last error','Tell the owner']],colors:['light-blue','yellow'],relative:{anchor:'@2',side:'below'}}]
    await start()
    let ids=[]
    if(after) {
      await control('board_draw',{items:[items[0],{...items[1],relative:{anchor:'@3',side:'below'}}]},/forward/)
      await control('board_draw',{items:[...items,{...items[1],text:'X'.repeat(300)}]},/clip/)
      await control('board_draw',{items,expectedRevision:rev()-1},/conflict/i)
      const dry=await raw('board_draw',{items,dryRun:true})
      assert.deepEqual(dry.warnings,[])
      assert.deepEqual(read(),saved)
      ids=(await record('board_draw',{items})).shapeIds
      writes=1
    } else {
      await control('board_draw',{items},/one relative/)
      for(const item of items){
        const r=await record('board_draw',{items:[{...item,relative:{...item.relative,anchor:ids.at(-1)??anchor}}]})
        ids.push(...r.shapeIds)
      }
      writes=3
    }
    const rec=records()
    result.positions=ids.map(id=>[rec[id].x,rec[id].y])
    assert.deepEqual(result.positions,[[540,40],[540,198],[540,328],[764,328]])
    assert.equal(rec[a.frameId].props.h,568)
    assert.equal(rec[a.frameId].props.w,1004)
    same(a.frameId)
    await snap(98,109,.9)
  }
  if(n===2) {
    const frameIds=[]
    for(const [name,x,y,h] of [['Policy',0,0,180],['Payloads',12,214,160],['Delivery',500,0,250],['Failures',482,268,160]]) {
      frameIds.push((await add(name,x,y,390,h,[box(name+' checks',40,40,300,h-80)])).frameId)
    }
    await start()
    const apply={frameIds,mode:'apply'}
    if(after) {
      const plan=await raw('board_repair',{...apply,mode:'plan'})
      assert.deepEqual(read(),saved)
      const commit=await record('board_repair',apply)
      assert.deepEqual(plan.moves,commit.moves)
      assert((await raw('board_repair',apply)).unchanged)
      writes=1
    } else await assert.rejects(record('board_repair',apply),/ambiguous/i)
    const rec=records()
    const pos=frameIds.map(id=>[rec[id].x,rec[id].y])
    assert.deepEqual(pos,[[0,0],[12,after?340:214],[500,0],[482,after?410:268]])
    result.gaps=[pos[1][1]-180,pos[3][1]-250]
    same(frameIds[1],frameIds[3])
    await snap(100,100,.98)
  }
  if(n===3) {
    const source=['export function send() {','  const tries = 3','  retry(tries)','  return tries','}'].join('\n')
    const {shapeIds:[shapeId]}=await add('Retry budget',0,0,540,340,[{...code,x:40,y:40,code:source,highlightLines:[3,4]}])
    const replace={find:'  const tries = 3',replacement:'  // One delivery attempt per region\n  const tries = 3'}
    await start()
    const edit=patch=>record('board_edit',{changes:[{shapeId,replace,...patch}]})
    if(after) {
      await control('board_edit',{changes:[{shapeId,replace:{find:'  retry(tries)\n',replacement:''}}]},/Ambiguous/)
      await edit({})
    } else {
      await control('board_edit',{changes:[{shapeId,replace}]},/highlightLines/)
      await edit({highlightLines:[4,5]})
    }
    writes=1
    const rec=records()[shapeId]
    assert.equal(label(rec),source.replace(replace.find,replace.replacement))
    result.lines=rec.meta.whiteboardCode.highlightLines
    assert.deepEqual(result.lines,[4,5])
    same(shapeId)
    await snap(135,99,1.32)
    const highlights=()=>page.locator('svg g:has(>rect[height="25"]) > text:last-child').allTextContents()
    assert.deepEqual(await highlights(),['  retry(tries)','  return tries'])
    await page.reload()
    await paint()
    assert.deepEqual(await highlights(),['  retry(tries)','  return tries'])
  }
  if(n===4){
    const {shapeIds:[shapeId]}=await add('Delivery states',0,0,870,380,[box('Queued',40,40,240,100),box('Delivered',590,40,240,100)])
    const move={x:315,y:40,text:'Retrying'}, extra={x:315,y:220,text:'Needs attention'}
    const args={shapeId,move,add:extra}
    await start()
    if(!after) {
      // v0.15 has a live repair overlay only for frames.
      await control('board_edit',{changes:[{shapeId,text:move.text}],preview:true},/preview|Unrecognized/i)
      await snap(80,138,1.05)
    } else {
      await control('preview16',{...args,add:move},/overlap/)
      await record('preview16',args)
      const bar=page.locator('.repair-bar')
      await bar.waitFor()
      assert.deepEqual(read(),saved)
      assert(await page.locator('button.primary').isDisabled())
      await snap(80,138,1.05)
      await bar.getByText('Dismiss').click()
      await bar.waitFor({state:'hidden'})
      assert.deepEqual(read(),saved)
      await raw('preview16',args)
      await bar.getByText('Apply locally').click()
      await page.getByText(/Unsaved/).first().waitFor()
      const local=()=>page.evaluate(()=>window.spikeEditor.getCurrentPageShapes().filter(s=>s.type==='geo').map(s=>[s.x,s.y,s.props.richText.content[0].content[0].text]).sort())
      assert.deepEqual(await local(),[[315,220,extra.text],[315,40,move.text],[590,40,'Delivered']])
      assert.deepEqual(read(),saved)
      await page.evaluate(()=>window.spikeEditor.undo())
      assert.deepEqual(await local(),[[40,40,'Queued'],[590,40,'Delivered']])
      assert.deepEqual(read(),saved)
      await page.reload()
      await paint()
      await raw('preview16',args)
      await bar.waitFor()
      await raw('board_edit',{changes:[{shapeId,text:'Superseded'}]})
      await paint()
      await bar.waitFor({state:'hidden'})
      assert(await page.locator('button.primary').isDisabled())
      result.checks=['dismiss','local apply','one undo','remote invalidation']
      result.controlWrites=1
    }
  }
  if(n===5){
    const {shapeIds}=await raw('board_draw',{items:[
      {...box('From'),key:'a'},{...box('To',320),key:'b'},{type:'connector',from:'a',to:'b'},
      ...Array.from({length:497},(_,i)=>box('Card '+i,40+i%25*220,200+Math.floor(i/25)*130))]})
    const since=rev(),base=await call('board_read',{compact:true})
    await raw('board_edit',{changes:[{shapeId:shapeIds[3],text:'Changed'}]})
    await raw('board_delete',{shapeIds:[shapeIds[2],shapeIds[4]]})
    await raw('board_draw',{items:[box('New',260,200)]})
    const revision=rev()
    const full=await call('board_read',{revision,compact:true})
    await raw('board_move',{shapeIds:[shapeIds[1]],dx:20,dy:0})
    await start()
    const name=after?'changes16':'board_read',args=after?{since,revision}:{revision,compact:true}
    const data=await record(name,args,false)
    if(after){
      assert.equal(data.shapes.upsert.length,2)
      assert.equal(data.shapes.remove.length,2)
      assert.equal(data.bindings.remove.length,2)
      for(const kind of ['shapes','pages','bindings']){
        const index=rows=>new Map(rows.map(s=>[s.id,s]))
        const map=index(base[kind])
        for(const id of data[kind]?.remove??[]) map.delete(id)
        for(const s of data[kind]?.upsert??[]) map.set(s.id,s)
        assert.deepEqual(map,index(full[kind]))
      }
      assert(!(await call(name,{since:revision,revision})).shapes)
      await assert.rejects(call(name,{since:revision+1,revision}),/newer/)
      assert.equal((await call(name,{since:revision})).shapes.upsert.length,1)
    } else assert.deepEqual(data,full)
    const samples=[]
    for(let i=-2;i<20;i++){
      const t=performance.now()
      await call(name,args)
      if(i>=0)samples.push(performance.now()-t)
    }
    result.ms=stats(samples)
    result.samples=samples.map(s=>+s.toFixed(2))
    assert.deepEqual(read(),saved)
  }
  if(n===6){
    // Warm, rendered trials. Compare the existing single-call absolute
    // path as well as three separate relative operations.
    const times={absolute:[],relative:[]}
    const inputs={}
    const cards=['Validate','Persist','Notify']
    for(let round=-2;round<20;round++){
      for(const kind of round%2?['relative','absolute']:['absolute','relative']){
        const y=(round+2)*900+(kind==='absolute'?0:430)
        const {frameId,shapeIds:[first]}=await add('Delivery '+round,0,y,1020,200,[box('Start')])
        await paint()
        await page.evaluate(y=>window.spikeEditor.setCamera({x:30,y:230-y,z:1}),y)
        const from=rev(),log=[],ids=[]
        async function append(items){
          const args={boardId,expectedRevision:from+log.length,frameId,fit:true,items}
          log.push(bytes(args))
          const r=await call('board_draw',args)
          ids.push(...r.shapeIds)
        }
        const t=performance.now()
        if(kind==='absolute') await append(cards.map((s,i)=>box(s,280+240*i)))
        else {
          const relative=(text,anchor)=>({type:'box',text,w:200,h:90,relative:{anchor,side:'rightOf'}})
          if(after) await append(cards.map((s,i)=>relative(s,i?'@'+i:first)))
          else for(const s of cards) await append([relative(s,ids.at(-1)??first)])
        }
        const savedAt=performance.now()
        await paint()
        const actual=await page.evaluate(ids=>ids.map(id=>{
          const s=window.spikeEditor.getShape(id)
          const el=document.querySelector('[data-shape-id="'+id+'"]')
          return [s.x,s.y,el?.textContent.trim()]
        }),ids)
        assert.deepEqual(actual,cards.map((s,i)=>[280+240*i,40,s]))
        assert(await page.locator('button.primary').isDisabled())
        const verified=performance.now()
        assert.equal(rev()-from,log.length)
        if(round>=0) {
          times[kind].push([savedAt-t,verified-t].map(v=>+v.toFixed(2)))
          inputs[kind]={calls:log.length,bytes:log.reduce((a,b)=>a+b)}
        }
      }
    }
    for(const [k,v] of Object.entries(times)) result[k]={...inputs[k],save:stats(v.map(t=>t[0])),verified:stats(v.map(t=>t[1])),samples:v}
    return result
  }
  assert.equal(rev()-saved.revision,writes+(result.controlWrites??0))
  result.writes=writes
  return result
}
const selected=process.argv.slice(3).map(Number)
for(let n=1;n<=6;n++){
  if(selected.length&&!selected.includes(n))continue
  const pair={n,name:names[n-1]}
  for(const after of [false,true]) {
    const side=after?'after':'before'
    console.log(n,pair.name,side)
    pair[side]=await stage(after,async open=>trial(await open('case'+n),n,after))
  }
  results.cases.push(pair)
  writeFileSync(resolve(output,'results.json'),JSON.stringify(results,null,2)+'\n')
}
