// The server and browser use real clocks. Include the full 30-second lease.
import {lab} from './lab.mjs';
import assert from 'node:assert/strict';
await lab(true,async({client,open,store})=>{
  const call=await client(),boardId='default';
  const {shapeIds}=await call('board_draw',{expectedRevision:0,boardId,
    items:[{type:'box',text:'Retry',x:50,y:90,w:220,h:80}]});
  const before=store.read('lab',boardId);
  const start=()=>call('board_activity',{boardId,shapeIds,state:'working',label:'Check attempts'});
  assert.equal((await start()).sent,0);
  const page=await open(call,boardId,480,'light');
  const chip=page.locator('.presence-chip');
  await chip.waitFor();
  await start();await chip.waitFor();
  await page.reload();await page.locator('.presence-layer').waitFor();
  await page.waitForTimeout(200);
  await chip.waitFor();
  await start();await chip.waitFor();
  await page.evaluate(()=>{window.began=performance.now();window.removed=new Promise(resolve=>{
    const ob=new MutationObserver(()=>{if(!document.querySelector('.presence-chip')){
      ob.disconnect();resolve(performance.now()-window.began);
    }});
    ob.observe(document.querySelector('.presence-layer'),{subtree:true,childList:true});
  });});
  await chip.waitFor({state:'detached',timeout:33000});
  const elapsed=await page.evaluate(()=>window.removed);
  assert(elapsed>=29500 && elapsed<32000);
  assert.deepEqual(store.read('lab',boardId),before);
  console.log('No panel sent 0, active lease replayed on open and reload, activity expired in',Math.round(elapsed),'ms, revision unchanged');
});
