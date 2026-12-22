// Generate a portable local report, or use --inline for T3's image resolver.
import { readFileSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const inline=process.argv.includes('--inline')
const folder=resolve(import.meta.dirname,'evidence')
const load=name=>JSON.parse(readFileSync(resolve(folder,name+'.json'),'utf8'))
const {cases}=load('results')
const {summary}=load('benchmark')
const metrics=[
 ['MCP calls','calls',0],['Request bytes','input',0],['Response bytes','output',0],
 ['Median verified time, ms','verifiedMs',2]
]
const charts=metrics.map(([heading,key,digits])=>{
  const values=['fullOnly','after'].map(k=>summary[k][key].median??summary[k][key])
  return '<div class="plot"><strong>'+heading+'</strong>'+values.map((v,i)=>
    '<div class="row"><span>'+(i?'Spike':'v0.14')+'</span><i><b style="width:'+v/Math.max(...values)*100+'%"></b></i><output>'+v.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})+'</output></div>').join('')+'</div>'
}).join('')
const descriptions=[
 ['Inspect a saved page','Read eight shapes and infer defects from their geometry.','Four findings come back directly. A tight gap, two overlapping cards, one outside card and one possible text clip. The board stays unchanged.'],
 ['Repair a stack','Read the card bounds and calculate a new frame height, then request reflow.','One repair request grows 2b and moves 2c. Both paths give a 160-unit gap. The separate column stays put.'],
 ['Place TypeScript beside a card','Read the frame and calculate the first clear position past the policy card.','Name the anchor. The prototype skips the occupied slot and grows the frame. Both paths place code at x = 540.'],
 ['Extend an annotated flow','The flow patch is refused because the frame contains a sticky and code.','The new bound arrow curves around a locked sticky. Original records other than the frame are unchanged.'],
 ['Preview a move','The dry run reports the destination in JSON. The canvas stays unchanged.','The amber outline shows where 2c will land. Applying creates a local unsaved edit. Dismiss, Undo and stale revision checks were exercised separately.'],
 ['Arrange two columns','Two column layouts give each stack a 160-unit gap in two revisions.','All four frames reach the same positions in one revision. Column membership is explicit.'],
 ['Edit one TypeScript field','Read the block, then send the entire replacement.','Replace one exact match. Both paths change readAt to Date. Ambiguous and missing matches are rejected.'],
 ['Follow the active section','A targeted read offers Jump to agent for an offscreen frame.','The user turns on Follow agent. The viewer moves to Delivery and names the frame. Turning it off leaves the camera still on the next read.'],
 ['Append a sequence phase','The existing flow patch schema rejects a new sequence phase.','Delete adds two messages and two notes, plus its phase label. All 20 existing child IDs survive. Requires a sequence created with the experimental metadata.']
]
const buttons=descriptions.map(([name],i)=>'<option value="'+(i+1)+'">'+(i+1)+' · '+name+'</option>').join('')
const pictures=descriptions.flatMap(([name,...details],i)=>['before','after'].map((side,j)=>{
  const result=cases[i+1][side]
  const path=(inline?folder:'evidence')+'/'+result.file
  const calls=result.log.length
  return '<section data-key="'+(i+1)+side+'" '+(i===3&&j?'':'hidden')+'><img src="'+path+'" alt="'+name+' · '+side+'"><div class="caption"><strong>'+calls+' call'+(calls===1?'':'s')+' · '+(result.refused?'refused':result.writes===1?'1 save':result.writes+' saves')+'</strong> '+details[j]+'</div></section>'
})).join('')
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Whiteboard v0.15 experiments</title>
<style>
${inline?'':':root{--foreground:#192436;--border:#cfdae0;--primary:#146754;--primary-foreground:white;--card:white;--secondary:#eff3f5;--chart-1:#7784ae;--chart-2:#12836c;--radius:10px;--font-sans:system-ui}body{max-width:900px;margin:24px auto!important;padding:0 12px}'}
*{box-sizing:border-box}body{margin:0;color:var(--foreground);font:14px/1.45 var(--font-sans)}nav,.row{display:flex;align-items:center;gap:6px}nav{flex-wrap:wrap;margin-bottom:10px}button,select{font:inherit;color:inherit;background:var(--card);padding:7px 10px;border:1px solid var(--border);border-radius:var(--radius);cursor:pointer}select{flex:1;min-width:180px;max-width:100%;font-weight:600}button[aria-pressed=true]{background:var(--primary);color:var(--primary-foreground)}img{display:block;width:100%;border-radius:var(--radius);border:1px solid var(--border)}.caption{margin:10px 0 14px;min-height:4.4em}.caption strong{margin-right:6px}h3{font-size:15px;margin:14px 0 10px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px}.plot{font-size:13px}.row{font-variant-numeric:tabular-nums;margin-top:5px;font-size:12px}.row span{width:36px}.row i{flex:1;background:var(--secondary);height:10px}.row b{display:block;height:100%;background:var(--chart-1)}.row:last-child b{background:var(--chart-2)}output{width:44px;text-align:right}footer{font-size:12px;opacity:.8;margin-top:12px}hr{border:0;border-top:1px solid var(--border)}@media(max-width:520px){select{flex-basis:100%}.grid{grid-template-columns:1fr}.caption{min-height:7.2em}}
</style><body>
<nav><select aria-label="Choose experiment">${buttons}</select><button aria-pressed="false" id="before">v0.14</button><button aria-pressed="true" id="after">Prototype</button></nav>
<main aria-live="polite">${pictures}</main><hr>
<h3>10 · One line changed in 101 lines of TypeScript</h3>
<div class="grid">${charts}</div>
<footer>Both paths start with the source they need. With an initial read, both take two calls and use 4,176 and 221 request bytes respectively. 20 trials per path, rotating order. Mean JSON bytes rounded to the nearest byte. Verified time includes the panel check. Timings exclude model reasoning and generation.</footer>
<script>
const pick=document.querySelector('select')
pick.value='4'
let side='after'
const buttons=document.querySelectorAll('button')
function show(){
  for(const el of document.querySelectorAll('section'))el.hidden=el.dataset.key!==pick.value+side
  for(const b of buttons)b.setAttribute('aria-pressed',String(b.id===side))
}
for(const b of buttons)b.onclick=()=>{side=b.id;show()}
pick.onchange=show
show()
</script></body></html>`
writeFileSync(resolve(import.meta.dirname,inline?'../../.build/v015-inline.html':'playback.html'),html)
