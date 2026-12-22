import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lab,inspectPath} from '../v010/lab.mjs';
import {auth} from '../v010/cases.mjs';

test('v0.15 a live flow patch avoids the locked sticky and code before and after reload', async () => {
  await lab(async open => {
    const {page,call,paint,read} = await open('mixed');
    const act = (name,args) => call(name,{expectedRevision:read().revision,...args});
    const {frame,...diagram} = auth;
    const {frameId} = await act('board_diagram',{frame,diagram});
    const node = key => Object.values(read().snapshot.store).find(s => s.meta?.whiteboardNode === key);
    const from = node('failure');
    const {shapeIds} = await act('board_draw',{frameId,items:[
      {type:'notes',x:from.x,y:from.y+240,rows:[['Verify lockout policy']]},
      {type:'code',x:from.x+400,y:from.y+400,language:'typescript',code:'export const retries = 3'},
    ]});
    const {snapshot} = read();
    snapshot.store[shapeIds[0]].isLocked = true;
    await act('board_update',{snapshot});
    await paint();
    const original = read();
    const patch = {addNodes:{lock:'Lock account'},addEdges:[['failure','lock','Three attempts']]};
    const plan = await act('board_diagram',{frameId,patch,dryRun:true});
    assert.deepEqual(read(),original);
    const saved = await act('board_diagram',{frameId,patch});
    assert.deepEqual(saved.bounds,plan.bounds);
    const to = node('lock');
    const edge = Object.values(read().snapshot.store).find(b => b.toId === to.id);
    for (const reload of [false,true]) {
      if (reload) {
        await page.reload();
        await page.locator('.tl-canvas').first().waitFor();
      }
      await paint();
      await call('frame_focus',{frameId});
      await paint();
      const path = await inspectPath(page,edge.fromId,from.id,to.id,shapeIds);
      assert.equal(path.hits,0);
      assert(path.startGap < 12 && path.endGap < 12);
      const saved = read();
      for (const id of shapeIds) assert.deepEqual(saved.snapshot.store[id],original.snapshot.store[id]);
      assert.equal(saved.revision,original.revision+1);
      assert(await page.locator('button.primary').isDisabled());
    }
  });
});
