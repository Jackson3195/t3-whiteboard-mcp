// Synthetic boards only. Warm prepared calls and cold authored inputs have
// different clocks and separate reports. Neither includes T3 sidebar docking.
import assert from 'node:assert/strict';
import {appendFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {lab} from './v010/lab.mjs';

const out='.build/placement';
mkdirSync(out,{recursive:true});
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const arms=['singles','absolute','batch'];
const targets=[['Check policy',538,54,240,95],['Queue',538,189,240,85],['Send',818,189,180,85]];
const absolute=([text,x,y,w,h])=>({type:'box',text,x,y,w,h});
const batch=targets.map(([text,,,w,h],i)=>({type:'box',text,w,h,
  relative:{anchor:i?'@'+i:'seed',side:i===1?'below':'rightOf'}}));

async function trial(open,row,input) {
  const {boardId,page,call,read,paint}=await open('placement-'+row.round+'-'+row.arm);
  const {frameId,shapeIds:[seed]}=await call('board_draw',{expectedRevision:1,
    frame:{name:'Delivery',x:0,y:0,w:1050,h:380},
    items:[absolute(['Intake',48,54,190,82]),absolute(['Reserved',292,44,206,140])]});
  await paint();
  await call('frame_focus',{frameId});
  await paint();
  const original=read();
  const calls=row.calls=[];
  const start=performance.now();
  const ids=[];
  async function draw(items) {
    const args={boardId,expectedRevision:2+calls.length,frameId,fit:true,items};
    const log={input:bytes(args)};
    calls.push(log);
    const result=await call('board_draw',args);
    log.output=bytes(result);
    ids.push(...result.shapeIds);
  }
  const items=input??(row.arm==='absolute'?targets.map(absolute):structuredClone(batch));
  assert.equal(items.length,3);
  for(const item of items) {
    assert.equal(!!item.relative,row.arm!=='absolute');
    if(item.relative?.anchor==='seed') item.relative.anchor=seed;
  }
  if(row.arm==='singles'){
    for(const item of items) {
      item.relative.anchor=ids.at(-1)??seed;
      await draw([item]);
    }
  } else await draw(items);
  row.saveMs=performance.now()-start;
  await paint();
  const saved=read();
  assert.equal(saved.revision,2+calls.length);
  const records=saved.snapshot.store;
  assert.equal(Object.keys(records).length,Object.keys(original.snapshot.store).length+3);
  for(const [id,s] of Object.entries(original.snapshot.store)) assert.deepEqual(records[id],s);
  const text=await page.evaluate(ids=>ids.map(id=>{
    const el=document.querySelector('.tl-shape[data-shape-id="'+id+'"]');
    const rect=el.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.x<0||rect.y<0||rect.right>innerWidth||rect.bottom>innerHeight) throw Error('Card offscreen');
    return el.textContent.trim();
  }),ids);
  assert.deepEqual(ids.map((id,i)=>{
    const s=records[id];
    assert.equal(s.parentId,frameId);
    return [text[i],s.x,s.y,s.props.w,s.props.h];
  }),targets);
  assert(await page.locator('button.primary').isDisabled());
  row.verifiedMs=performance.now()-start;
  row.verifiedAt=Date.now();
  row.pass=true;
}

function summarize(rows,metric) {
  const groups=Map.groupBy(rows,r=>r.model ? JSON.stringify([r.model,r.arm]) : r.arm);
  return Array.from(groups,([group,values])=>{
    const ms=values.filter(r=>r.pass).map(r=>r[metric]).sort((a,b)=>a-b);
    const n=ms.length;
    return {group,attempts:values.length,failed:values.length-n,
      medianMs:n?(ms[Math.floor((n-1)/2)]+ms[Math.floor(n/2)])/2:null,p95Ms:ms[Math.ceil(n*.95)-1]??null};
  });
}

const [mode,arm,model,timestamp]=process.argv.slice(2);
const file=out+'/authored.jsonl';
if(mode==='--agent') {
  const start=Date.parse(timestamp);
  assert(['absolute','batch'].includes(arm)&&model&&start<=Date.now(),'Use --agent absolute|batch MODEL REQUESTED_AT_ISO');
  const raw=readFileSync(0,'utf8');
  const row={arm,model,round:0,start,receivedAt:Date.now(),bytes:Buffer.byteLength(raw),pass:false};
  try {
    const items=JSON.parse(raw);
    assert(Array.isArray(items));
    await lab(open=>trial(open,row,items));
  } finally {
    row.elapsedMs=(row.verifiedAt??Date.now())-start;
    appendFileSync(file,JSON.stringify(row)+'\n');
    console.log(row);
  }
} else if(mode==='--summary') {
  console.table(summarize(readFileSync(file,'utf8').trim().split('\n').map(s=>JSON.parse(s)),'elapsedMs'));
} else {
  const count=Number(mode??20);
  assert(Number.isInteger(count)&&count>=1&&count<=1000);
  const rows=[];
  await lab(async open=>{
    for(let i=0;i<count+2;i++) for(let j=0;j<arms.length;j++) {
      const row={arm:arms[(i+j)%arms.length],round:i,pass:false};
      try { await trial(open,row); }
      catch(error) { row.error=error.message; console.error(row); process.exitCode=1; }
      if(i>=2||!row.pass) rows.push(row);
    }
  });
  const summary=summarize(rows,'verifiedMs');
  writeFileSync(out+'/warm.json',JSON.stringify({summary,rows},null,2));
  console.table(summary);
}
