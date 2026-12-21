import {createShapeId} from '@tldraw/tlschema';
import {lab} from './lab.mjs';
import {auth} from '../v010/cases.mjs';
import {mixed,asCode,stage,project} from './editing/prototypes.mjs';
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const out=resolve(process.argv[2] ?? '.build/v013');
mkdirSync(out,{recursive:true});
await lab(true,async({client,open,store})=>{
  const call=await client(),boardId='default',read=()=>store.read('lab',boardId);
  const {frame,...diagram}=auth;
  const {frameId}=await call('board_diagram',{frame,diagram,expectedRevision:0});
  const fail=Object.values(read().snapshot.store).find(s=>s.meta?.whiteboardNode==='failure');
  const {shapeIds:[note,code]}=await call('board_draw',{frameId,expectedRevision:1,items:[
    {type:'notes',x:fail.x,y:fail.y+240,rows:[['Verify lockout policy']]},
    {type:'code',x:fail.x+400,y:fail.y+400,filename:'auth.ts',language:'typescript',code:'export const maxAttempts = 3;\n'}
  ]});
  const doc=stage({read,call});
  doc.records[note].isLocked=true;
  await doc.save();
  const page=await open(call);
  await call('board_activity',{boardId,state:'working',label:'Adding lockout branch',shapeIds:[fail.id,note]});
  const before=read(), change=stage({read,call});
  await mixed(change,frameId,{addNodes:{lock:'Lock account'},addEdges:[['failure','lock','Three attempts']]});
  const {revision}=await change.save();
  const graph=project(read(),frameId);
  const arrow=graph.edges.find(([a,b])=>a==='failure'&&b==='lock')[3];
  await call('board_activity',{boardId,state:'clear'});
  for(const phase of ['live','reloaded']) {
    if(phase==='reloaded') await page.reload();
    await page.getByText('· v'+revision,{exact:true}).waitFor();
    await call('frame_focus',{boardId,frameId});
    await page.waitForFunction(()=>document.fonts.status==='loaded');
    const sample=await page.evaluate(({arrow,note,code})=>{
      const find=id=>document.querySelector('[data-shape-id="'+id+'"]');
      const path=find(arrow).querySelector('svg > g > g path');
      const len=path.getTotalLength(),m=path.getScreenCTM();
      const boxes=[note,code].map(id=>find(id).getBoundingClientRect());
      const label=find(arrow).querySelector('.tl-text-content').getBoundingClientRect();
      const points=Array.from({length:Math.ceil(len*2)+1},(_,i)=>path.getPointAtLength(i/2).matrixTransform(m));
      return {samples:points.length,hits:boxes.map(b=>points.filter(p=>p.x>b.left&&p.x<b.right&&p.y>b.top&&p.y<b.bottom).length),
        overlap:boxes.some(b=>b.left<label.right&&label.left<b.right&&b.top<label.bottom&&label.top<b.bottom)};
    },{arrow,note,code});
    console.log('mixed',phase,sample);
    await page.screenshot({path:resolve(out,'mixed-'+phase+'.png')});
    assert.deepEqual(sample.hits,[0,0]);
    assert(!sample.overlap);
    assert(await page.locator('button.primary').isDisabled());
    for(const [id,s] of Object.entries(before.snapshot.store))if(id!==frameId)assert.deepEqual(read().snapshot.store[id],s);
  }
  for(const replaceId of [false,true]) {
  const other=replaceId?'replacement':'source',source='  const ok = true;\n\t// <script>\n';
  const {shapeIds:[id]}=await call('board_draw',{boardId:other,expectedRevision:0,items:[{type:'text',x:20,y:20,text:'Sample'}]});
  await call('board_edit',{boardId:other,expectedRevision:1,changes:[{shapeId:id,text:source}]});
  const tab=await open(call,other);
  const conversion=stage({read:()=>store.read('lab',other),call});
  asCode(conversion,id,'typescript');
  const targetId=replaceId?createShapeId():id;
  if(replaceId) {
    conversion.records[targetId]={...conversion.records[id],id:targetId};
    delete conversion.records[id];
  }
  await conversion.save();
  await tab.context().grantPermissions(['clipboard-read','clipboard-write']);
  for(const phase of ['live','reloaded']){
    if(phase==='reloaded')await tab.reload();
    await tab.getByText('· v3',{exact:true}).waitFor();
    await tab.evaluate(id=>{
      const e=window.spikeEditor;
      e.zoomToBounds(e.getShapePageBounds(id),{targetZoom:1,inset:160});
    },targetId);
    await tab.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const rendered=await tab.locator('[data-code=typescript]').count();
    console.log(replaceId?'replacement':'same ID',phase,'rendered',rendered);
    if(!replaceId && phase==='live' && !rendered)continue;
    await tab.locator('[data-code=typescript]').waitFor();
    await tab.getByText('Copy',{exact:true}).click();
    assert.equal(await tab.evaluate(()=>navigator.clipboard.readText()),source);
    assert(await tab.locator('button.primary').isDisabled());
    console.log('conversion',phase,'exact clipboard');
  }
  }
});
