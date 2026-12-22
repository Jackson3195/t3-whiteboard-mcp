// Case 10. Counterbalance order, edit the same block both ways and make
// identical assertions on the saved text, displayed line and clean panel.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { lab } from './v010/lab.mjs'
import { label } from '../shared/selection.mjs'

export async function benchmark(run,baseline,replace,out) {
mkdirSync(out,{recursive:true})
const bytes=x=>Buffer.byteLength(JSON.stringify(x))
const rows=[]
const round=x=>+x.toFixed(2)
const targets=['const retries = 3','const retries = 4']
await run(async open=>{
  const boardId='budget'
  const {page,call,paint,read}=await open(boardId)
  let code=[targets[0],...Array.from({length:100},(_,i)=>'export const rule'+i+' = { active: true }')].join('\n')
  const {shapeIds:[shapeId]}=await call('board_draw',{expectedRevision:1,items:[{type:'code',language:'typescript',code,x:0,y:0}]})
  await paint()

  for(let i=0;i<22;i++){
    const order=['before','after','fullOnly','readReplace']
    for(const [pos,mode] of [...order.slice(i%4),...order.slice(0,i%4)].entries()){
      const j=pos%2
      const row={i,mode,calls:[],status:'pending'}
      const expectedRevision=read().revision
      async function invoke(name,input){
        const args={boardId,...input}
        const result=await call(name,args)
        row.calls.push({name,input:bytes(args),output:bytes(result)})
        return result
      }
      const t=performance.now()
      const find=targets[j],replacement=targets[1-j]
      let src=code
      if(mode==='before'||mode==='readReplace'){
        const {shapes:[s]}=await invoke('board_read',{shapeIds:[shapeId]})
        src=s.code??s.text
        assert(src.includes(find))
      }
      if(mode==='before'||mode==='fullOnly'){
        await invoke('board_edit',{expectedRevision,changes:[{shapeId,code:src.replace(find,replacement)}]})
      }else await replace(invoke,shapeId,find,replacement,expectedRevision)
      row.save=round(performance.now()-t)
      await paint()
      const rendered=await page.locator('.tl-shape[data-shape-id="'+shapeId+'"]').first().innerText()
      assert(rendered.includes(replacement))
      assert(await page.locator('button.primary').isDisabled())
      code=code.replace(find,replacement)
      assert.equal(label(read().snapshot.store[shapeId]),code)
      assert.equal(read().revision,expectedRevision+1)
      row.verified=round(performance.now()-t)
      row.status='pass'
      if(i>=2) rows.push(row)
    }
  }
})
const summary={}
for(const mode of ['before','after','fullOnly','readReplace']){
  const group=rows.filter(r=>r.mode===mode)
  const quantiles=key=>{
    const sorted=group.map(r=>r[key]).sort((a,b)=>a-b)
    return {median:round((sorted[9]+sorted[10])/2),p95:sorted[18]}
  }
  const mean=key=>group.reduce((sum,r)=>sum+r.calls.reduce((s,c)=>s+c[key],0),0)/group.length
  summary[mode]={samples:group.length,calls:group[0].calls.length,input:mean('input'),output:mean('output'),
    saveMs:quantiles('save'),verifiedMs:quantiles('verified')}
}
console.log(summary)
writeFileSync(resolve(out,'benchmark.json'),JSON.stringify({baseline,summary,rows},null,2))

}

if(import.meta.main) {
  await benchmark(lab,'board_edit',(invoke,shapeId,find,replacement,expectedRevision)=>
    invoke('board_edit',{expectedRevision,changes:[{shapeId,replace:{find,replacement}}]}),
    resolve(process.argv[2]??'.build/benchmark-edit'))
}
