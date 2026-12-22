import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercise,focus,reload} from './render.mjs';
import {label} from '../../shared/selection.mjs';

const frame={name:'Review',x:0,y:0,w:780,h:480};
const card={type:'box',x:40,y:40,w:240,h:110,text:'Queued'};
const code={type:'code',language:'typescript',code:'first\nsecond\nlast',highlightLines:[2]};
const unsaved=page=>page.getByText(/Unsaved/).first().waitFor();
const save=async(page,n)=>{
  await page.locator('button.primary').click();
  await page.getByText('· v'+n,{exact:true}).waitFor();
};

test('16.1 preview a relative batch including growth, apply once and persist the exact IDs',()=>exercise('preview-add',async ctx=>{
  const {call,read,page}=ctx;
  const {frameId,shapeIds:[anchor]}=await call('board_draw',{expectedRevision:1,frame:{...frame,w:340,h:180},items:[card]});
  await focus(ctx,frameId);
  const original=read();
  const args={expectedRevision:2,preview:true,items:[{...code,relative:{anchor,side:'rightOf'}},
    {type:'notes',rows:[['Test','Deploy']],relative:{anchor:'@1',side:'below'}}]};
  const proposal=await call('board_draw',args);
  assert(proposal.dryRun);
  await page.locator('.proposal [fill]').first().waitFor();
  assert.equal(await page.locator('.proposal').count(),3);
  assert.deepEqual(read(),original);
  await page.getByRole('button',{name:'Dismiss',exact:true}).click();
  assert.equal(await page.locator('.proposal').count(),0);
  const result=await call('board_draw',args);
  await page.getByText('Apply locally').click();
  await unsaved(page);
  assert.deepEqual(read(),original);
  await assert.rejects(call('board_draw',args),/unsaved/i);
  await save(page,3);
  await reload(ctx);
  const records=read().snapshot.store;
  for(const c of result.changes)assert(records[c.id]);
  const id=result.changes.find(c=>c.kind==='Add').id;
  assert.equal(label(records[id]),code.code);
  assert.deepEqual(records[anchor],original.snapshot.store[anchor]);
  assert(await page.locator('button.primary').isDisabled());
}));

test('16.2 edit and move preview dismisses on revision change, Undo restores a move',()=>exercise('preview-edit',async ctx=>{
  const {call,read,page}=ctx;
  const {frameId,shapeIds:[shapeId,small]}=await call('board_draw',{expectedRevision:1,fit:false,frame,items:[
    card,{...card,text:'A',x:560,w:60,h:60}]});
  await focus(ctx,frameId);
  const edit=(id,text)=>call('board_edit',{expectedRevision:2,preview:true,changes:[{shapeId:id,text}]});
  await assert.rejects(edit(small,'WWWWWWWWWWWW WWWWWWWWWWW'),/clip/);
  await edit(shapeId,'Pending');
  await page.locator('.proposal').getByText('Pending').waitFor();
  await call('board_edit',{expectedRevision:2,changes:[{shapeId,text:'New'}]});
  await page.getByText(/Content preview closed/).waitFor();
  assert.equal(await page.locator('.proposal').count(),0);
  await page.getByRole('button',{name:'Dismiss',exact:true}).click();
  await ctx.paint();
  const move=dx=>call('board_move',{expectedRevision:3,preview:true,shapeIds:[shapeId],dx,dy:0});
  await assert.rejects(move(500),/overlap/);
  const shape=page.locator('.tl-shape[data-shape-id="'+shapeId+'"]').first();
  const x=async()=>(await shape.boundingBox()).x;
  const from=await x();
  await move(160);
  await page.getByText('Apply locally').click();
  await unsaved(page);
  assert(await x()>from);
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(({id,from})=>Math.abs(document.querySelector('.tl-shape[data-shape-id="'+id+'"]').getBoundingClientRect().x-from)<1,{id:shapeId,from});
  assert.equal(read().revision,3);
}));

test('16.3 typed insertion and MCP change keep the highlighted statement through reload',()=>exercise('highlight-lines',async ctx=>{
  const {call,read,page}=ctx;
  const {frameId,shapeIds:[shapeId]}=await call('board_draw',{expectedRevision:1,frame,items:[{...code,x:40,y:40}]});
  await focus(ctx,frameId);
  const block=page.locator('[data-code=typescript]');
  const r=await block.boundingBox();
  await page.mouse.dblclick(r.x+110,r.y+70);
  const input=page.getByLabel('Source code');
  await input.evaluate(t=>t.setSelectionRange(0,0));
  await input.pressSequentially('new');
  await input.press('Enter');
  await input.press('Escape');
  await save(page,3);
  assert.deepEqual(read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines,[3]);
  await call('board_edit',{expectedRevision:3,changes:[{shapeId,replace:{find:'new\n',replacement:''}}]});
  await ctx.paint();
  await reload(ctx);
  assert.deepEqual(read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines,[2]);
  assert.equal(await block.locator('g:has(>rect[height="25"]) > text:last-child').textContent(),'second');
}));

test('16.4 preview preserves explicit and previously grown card heights through save and reload',()=>exercise('preview-sizes',async ctx=>{
  const {page,read,call}=ctx;
  const {frameId,shapeIds:[a,b]}=await call('board_draw',{expectedRevision:1,frame,
    items:[{...card,h:90},{...card,x:400,h:90}]});
  const {snapshot}=read();
  snapshot.store[b].props.growY=80;
  await call('board_update',{expectedRevision:2,snapshot});
  await ctx.paint();
  await focus(ctx,frameId);
  const text='A long label that needs several wrapped lines to fit inside this card without any clipping at all';
  await call('board_edit',{expectedRevision:3,preview:true,changes:[
    {shapeId:a,text,h:260},{shapeId:b,text:'Shorter'}]});
  await page.getByText('Apply locally').click();
  await unsaved(page);
  assert.equal(await page.getByRole('alert').count(),0);
  assert.equal(read().revision,3);
  await save(page,4);
  await reload(ctx);
  const records=read().snapshot.store;
  assert.equal(label(records[a]),text);
  assert.equal(label(records[b]),'Shorter');
  assert.deepEqual([records[a].props.h,records[a].props.growY],[260,0]);
  assert.deepEqual([records[b].props.h,records[b].props.growY],[90,80]);
}));

test('16.5 failed local Apply rolls back all changes and clears the draft guard',()=>exercise('preview-rollback',async ctx=>{
  const {page,read,call}=ctx;
  // Simulate a stale editor unable to apply the second update. The first
  // card has already changed by the time the geometry check fails.
  await page.routeWebSocket('**/*',ws=>{
    const server=ws.connectToServer();
    server.onMessage(raw=>{
      const msg=JSON.parse(raw);
      if(msg.command==='previewContent')msg.moves[1].card.id='shape:missing';
      ws.send(JSON.stringify(msg));
    });
  });
  await reload(ctx);
  const {shapeIds:[a,b]}=await call('board_draw',{expectedRevision:1,frame,items:[card,{...card,x:400}]});
  await ctx.paint();
  const original=read();
  await call('board_edit',{expectedRevision:2,preview:true,changes:[{shapeId:a,text:'A'},{shapeId:b,text:'B'}]});
  await page.getByText('Apply locally').click();
  await page.getByText(/Preview cancelled/).waitFor();
  assert(await page.locator('button.primary').isDisabled());
  assert.equal(await page.locator('.tl-shape[data-shape-id="'+a+'"]').first().textContent(),'Queued');
  assert.deepEqual(read(),original);
  assert.equal((await call('board_list',{boardId:undefined})).panels[0].unsaved,false);
  await call('board_edit',{expectedRevision:2,changes:[{shapeId:a,text:'Recovered'}]});
  await ctx.paint();
  assert.equal(read().revision,3);
}));

test('16.6 a preview affects only the selected panel when two viewers are open',()=>exercise('preview-panels',async ctx=>{
  const {page,call,read}=ctx;
  const {shapeIds}=await call('board_draw',{expectedRevision:1,frame,items:[card]});
  await ctx.paint();
  const second=await page.context().browser().newPage();
  try {
    const {target}=await call('board_open');
    await second.goto('http://127.0.0.1:'+target.port+target.path);
    await second.getByText('· v2',{exact:true}).waitFor({timeout:6000});
    const args={shapeIds,dx:250,dy:0,preview:true,expectedRevision:2};
    await assert.rejects(call('board_move',args),/Multiple panels/);
    const path=new URL(second.url()).pathname;
    let viewer;
    for(let i=0;i<50&&!viewer;i++){
      viewer=(await call('board_list',{boardId:undefined})).panels.find(p=>p.path===path);
      if(!viewer) await second.waitForTimeout(40);
    }
    assert(viewer);
    await call('board_move',{...args,panelId:viewer.panelId});
    await second.locator('.proposal').waitFor({timeout:5000});
    assert.equal(await page.locator('.proposal').count(),0);
    await second.getByRole('button',{name:'Dismiss',exact:true}).click();
    assert.equal(read().revision,2);
  } finally {await second.close();}
}));
