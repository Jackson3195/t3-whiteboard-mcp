// One paired, timed agent exercise. Includes CLI latency, reading and startup.
// No editor or server is kept alive between requests. Keep each pair separate.
import {readFileSync,writeFileSync, mkdirSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {lab,trial,visibility} from './lab.mjs'
const [action,side]=process.argv.slice(2)
assert(['before','after'].includes(side))
const out=resolve(process.env.PILOT_DIR||'.build/v010-pilot')
mkdirSync(out,{recursive:true})
const file=out+'/'+side+'.json'
const prompt=`Create an editable frame named Orders on the blank open board and focus it. Participants Web, API, DB in order. Two workstreams UI and Data. Phase Lookup: Web -> API "GET order", API -> Web "Order" (reply). Notes "Show order", "Read record". Phase Submit: Web -> API "POST order", API -> DB "Insert", DB -> API "Saved" (reply), API -> Web "Created" (reply). Notes "Disable button", "Validate input". Keep all wording and align the notes to the phases.`
if(action==='start'){
  if(existsSync(file))throw Error('Existing trial. Use a fresh PILOT_DIR.')
  writeFileSync(file,JSON.stringify({start:Date.now(),attempts:[]}))
  console.log(prompt)
  console.log(side==='before'?
    'Use skills/whiteboard-drawing/SKILL.md and references/layouts.md. Supply {"name":"Orders","w":...,"h":...,"items":[...]} with frame-local editable board_draw items. Harness sets frame origin, IDs, revisions and focus.':
    'Use review/v010/quick-guide.md. Supply {"frame":"Orders","participants":[...],"workstreams":[...],"phases":[...]}. Harness sets IDs, revision and focus.')
}else{
  assert.equal(action,'submit')
  const state=JSON.parse(readFileSync(file))
  assert(!state.success)
  const source=readFileSync(0,'utf8').trim()
  const attempt={authoringWallMs:Date.now()-state.start,sourceBytes:Buffer.byteLength(source)}
  state.attempts.push(attempt)
  try{
    const input=JSON.parse(source)
    attempt.input=input
    await lab(async open=>{
      const ctx=await open('Orders')
      await ctx.paint()
      const output=await trial(ctx,side,input)
      const {shapes}=await ctx.call('board_read',{compact:true})
      assert.equal(shapes.find(s=>s.type==='frame').name,'Orders')
      const get=text=>shapes.find(s=>s.text===text)
      const centers=['Web','API','DB'].map(t=>get(t).x+get(t).w/2)
      assert(centers[0]<centers[1]&&centers[1]<centers[2])
      const messages=[['GET order',0,1],['Order',1,0],['POST order',0,1],['Insert',1,2],['Saved',2,1],['Created',1,0]]
      let y=0
      for(const [i,[text,from,to]] of messages.entries()){
        const s=get(text)
        assert.equal(s.type,'arrow')
        assert(s.y>y)
        assert(Math.abs(s.x-centers[from])<2&&Math.abs(s.x+s.end.x-centers[to])<2)
        assert.equal(s.dash,[1,4,5].includes(i)?'dashed':'solid')
        y=s.y
      }
      for(const [phase,left,right] of [['Lookup','Show order','Read record'],['Submit','Disable button','Validate input']]){
        for(const [t,col] of [[left,'UI'],[right,'Data']]){
          const p=get(phase),n=get(t)
          assert.equal(n.type,'note')
          assert(Math.abs(n.x-get(col).x)<2&&Math.abs(n.y+100-p.y-p.h/2)<2)
        }
      }
      // Same safe-area correction for both variants. Time includes it.
      await ctx.page.mouse.move(55,404)
      await ctx.page.keyboard.down('Control')
      await ctx.page.mouse.wheel(0,18)
      await ctx.page.waitForTimeout(90)
      await ctx.page.mouse.wheel(0,14)
      await ctx.page.keyboard.up('Control')
      await ctx.page.waitForTimeout(350)
      attempt.visibility=await visibility(ctx.page)
      assert.deepEqual(attempt.visibility,{inView:6,coveredByPalette:0})
      attempt.wallMs=Date.now()-state.start
      attempt.executionMs=output.ms
      await ctx.page.screenshot({path:out+'/'+side+'.png'})
      state.success=true
    })
  }catch(e){attempt.error=e.message;process.exitCode=1}
  writeFileSync(file,JSON.stringify(state,null,2)+'\n')
  console.log({side,tries:state.attempts.length,...attempt,input:undefined})
}
