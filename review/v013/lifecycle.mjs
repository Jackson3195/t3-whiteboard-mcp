import {lab} from './lab.mjs';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve(process.argv[2] ?? '.build/v013');
mkdirSync(out,{recursive:true});
await lab(true,async({client,open,store})=>{
  const call=await client(),boardId='default';
  const {shapeIds}=await call('board_draw',{expectedRevision:0,boardId,
    items:[{type:'box',text:'Retry',x:50,y:90,w:220,h:80}]});
  const page=await open(call,boardId,360);
  const chip=page.locator('.presence-chip');
  const edit=(expectedRevision,text)=>call('board_edit',{boardId,expectedRevision,changes:[{shapeId:shapeIds[0],text}]});
  const read=()=>store.read('lab',boardId);
  const before=read();
  const args={boardId,shapeIds};
  const compact=await call('board_read',args);
  assert.deepEqual(await call('board_read',{...args,activity:'Checking retry policy'}),compact);
  await chip.getByText(/Checking retry/).waitFor();
  assert.deepEqual(read(),before);
  await call('board_activity',{...args,state:'working',agent:'Astra',label:'Refactoring auth'});
  await chip.getByText(/Refactoring auth/).waitFor();
  await page.evaluate(()=>{
    window.seen=[];
    new MutationObserver(()=>window.seen.push(document.querySelector('.presence-chip')?.innerText ?? null))
      .observe(document.querySelector('.presence-layer'),{subtree:true,childList:true,characterData:true});
  });
  await edit(1,'Review');
  await page.getByText('· v2',{exact:true}).waitFor();
  await assert.rejects(edit(1,'Invalid'),/conflict/);
  assert((await edit(2,'Review')).unchanged);
  await edit(2,'Approve');
  await page.getByText('· v3',{exact:true}).waitFor();
  const title='Astra · Refactoring auth';
  assert.equal(await chip.innerText(),title);
  assert((await page.evaluate(()=>window.seen)).every(t=>t===title));
  const peer=await open(call,boardId,490);
  await peer.getByText(title,{exact:true}).waitFor();
  await page.reload(); await page.getByText(title,{exact:true}).waitFor();
  await page.screenshot({path:resolve(out,'multi-step.png')});
  await call('board_activity',{boardId,state:'finish'});
  await chip.getByText(/Astra · Finished/).waitFor();
  await peer.getByText(/Astra · Finished/).waitFor();
  await chip.waitFor({state:'detached'});
  assert.equal(read().revision,3);
  console.log('Read with activity, two writes, stale retry, no-op, join, reload, explicit finish passed.');
  // Real Undo by pointer, while a declaration is visible.
  await call('board_activity',{...args,state:'working',label:'Checking retry'});
  await chip.waitFor();
  await page.evaluate(id=>{
    const e=window.spikeEditor;
    e.markHistoryStoppingPoint('test manual move');
    e.updateShape({id,type:'geo',x:e.getShape(id).x+10});
  },shapeIds[0]);
  await page.getByTestId('quick-actions.undo').click();
  await page.waitForFunction(id=>window.spikeEditor.getShape(id).x===50,shapeIds[0]);
  await page.getByTestId('quick-actions.redo').click();
  await page.waitForFunction(id=>window.spikeEditor.getShape(id).x===60,shapeIds[0]);
  await page.evaluate(id=>{window.spikeEditor.select(id)},shapeIds[0]);
  await page.getByTestId('quick-actions.delete').click();
  await page.waitForFunction(id=>!window.spikeEditor.getShape(id),shapeIds[0]);
  await page.getByTestId('quick-actions.undo').click();
  await chip.waitFor();
  assert.equal(read().revision,3);
  console.log('360 px Undo, Redo, Delete and Undo restored the target without saving.');
});
