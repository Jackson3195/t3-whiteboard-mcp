import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
const inline=process.argv.includes('--inline')
const assets=resolve(import.meta.dirname,'evidence')
const load=name=>JSON.parse(readFileSync(resolve(assets,name+'.json'),'utf8'))
const {cases}=load('results')
const pilot=load('pilot')
const pct=(a,b)=>Math.round(a/b*10000)/100
const [batch,columns,marks,preview,delta,bench]=cases
const fig=[
 ['Relative batch','Three successive saves place code, a card and two notes.','One request references earlier items and skips the existing card. All four positions match.'],
 ['Frame spacing','The 12 and 18 unit offsets prevent repair. Gaps measure 34 and 18.','One save opens both gaps to 160 while preserving every horizontal position.'],
 ['Code highlights','The caller supplies new line numbers 4 and 5 after inserting the comment.','The same replacement preserves both marked statements without explicit line numbers.'],
 ['Change preview','The editor shows saved content. Frame repair is the only visual preview.','Purple shows the proposed move and rename. Green shows the addition. Local Apply leaves the saved board untouched.']
]
const shots=fig.map(([title,...captions],i)=>'<div class="pair" '+(i===1?'':'hidden')+'>'+captions.map((caption,j)=>{
  const side=j?'after':'before',file=cases[i][side].file
  return '<figure><figcaption><b>'+(j?'Prototype':'v0.15')+'</b> '+caption+'</figcaption><img alt="'+title+' '+side+'" src="'+(inline?resolve(assets,file):'evidence/'+file)+'"></figure>'
}).join('')+'</div>').join('')
function plot(title,rows,unit){
  const max=Math.max(...rows.map(r=>r[1]))
  return '<section><strong>'+title+'</strong>'+rows.map(([label,v],i)=>
    '<div class="row"><span>'+label+'</span><div class="track"><div class="bar" style="background:var(--chart-'+(i===rows.length-1?'2':'1')+', '+(i===rows.length-1?'#168179':'#6d82bf')+');width:'+pct(v,max)+'%"></div></div><output>'+v.toLocaleString('en-US')+unit+'</output></div>').join('')+'</section>'
}
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Whiteboard v0.16 experiments</title>
<style>
*{box-sizing:border-box}body{margin:0;color:var(--foreground,#243246);font:14px/1.45 var(--font-sans,system-ui)}
main{max-width:1100px;margin:auto}nav{display:flex;gap:6px;flex-wrap:wrap}
button{color:inherit;font:inherit;padding:6px 10px;border-radius:7px;border:1px solid var(--border,#c9d3df);background:transparent;cursor:pointer}
button[aria-pressed=true]{background:var(--primary,#244577);color:var(--primary-foreground,white)}
.pair:not([hidden]){display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0 16px}figure{margin:0;display:flex;flex-direction:column;justify-content:space-between}
figcaption{font-size:13px;margin-bottom:8px}figcaption b{display:block;font-size:14px;margin-bottom:3px}
img{width:100%;display:block;border-radius:var(--radius,9px);border:1px solid var(--border,#d1dbe2)}
section{margin-top:14px}strong{display:block;margin-bottom:7px}
.row{display:grid;grid-template-columns:124px 1fr 81px;gap:8px;align-items:center;font-size:13px;padding:2px 0}
.track{background:var(--secondary,#eaf0f5);border-radius:4px}.bar{height:10px;border-radius:4px;min-width:1px}
output{text-align:right;font-variant-numeric:tabular-nums}p{color:var(--muted-foreground,#586577);font-size:12px;margin:5px 0 0}
@media(max-width:530px){.pair:not([hidden]){grid-template-columns:1fr}.row{grid-template-columns:105px 1fr 74px}button{font-size:12px}}
${inline?'':'main{padding:28px}body{background:#f6f8fa}h1{font-size:22px}'}
</style><body><main>${inline?'':'<h1>Whiteboard v0.16 experiments</h1>'}
<nav aria-label="Compare scenarios">${fig.map(([name],i)=>'<button aria-pressed="'+(i===1)+'">'+name+'</button>').join('')}</nav>
${shots}
${plot('Time to a verified drawing', [['Three relative calls',bench.before.relative.verified.median],['Fixed coordinates',bench.before.absolute.verified.median],['Relative batch',bench.after.relative.verified.median]],' ms')}
<p>Median of 20 warm runs per path, including browser checks. Coordinates were supplied for the fixed layout.</p>
${plot('Response size on a 500-shape board',[['Compact read',delta.before.calls[0].output],['Changes only',delta.after.calls[0].output]],' B')}
<p>Both reads recover the same compact records with a cached base. Computing changes took ${delta.after.ms.median} ms versus ${delta.before.ms.median} ms for the compact read.</p>
${plot('Opus 5.6 pilot from request to verified drawing',pilot.map((r,i)=>[i?'Relative batch':'Fixed coordinates',r.throughPaintMs/1000]),' s')}
<p>One prompt per path. Includes task startup and a fresh browser. Both worked on the first attempt.</p>
</main><script>
const buttons=Array.from(document.querySelectorAll('button'))
buttons.forEach((b,i)=>b.onclick=()=>{
  buttons.forEach((other,k)=>other.setAttribute('aria-pressed',String(k===i)))
  document.querySelectorAll('.pair').forEach((pair,k)=>pair.hidden=i!==k)
})
</script></body></html>`
writeFileSync(resolve(import.meta.dirname,inline?'../../.build/v016-inline.html':'playback.html'),html)
