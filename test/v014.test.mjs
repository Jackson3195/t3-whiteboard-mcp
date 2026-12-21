import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { registerActivity, activityHub } from '../server/activity.mjs';
import { z } from 'zod';

const frame = { name: 'Section', x: 0, y: 0, w: 480, h: 200 };
const box = { type: 'box', x: 40, y: 40, w: 340, h: 100, text: 'Review' };
const boardId = 'default';

test('reflow previews match atomic growth, keep neighbouring columns fixed and reject locked frames', async t => {
  const { change, read, edit } = await fixture(t);
  const add = async (x,y,w=480) => (await change('frame_create', { ...frame,x,y,w })).frameId;
  const frameId = await add(0,0), b = await add(0,360), c = await add(0,720), other = await add(620,360);
  const grow = args => change('frame_update', { frameId, h: 450, ...args });
  const saved = read();
  await assert.rejects(grow(), /frame-overlap/);
  const preview = await grow({ dryRun:true, reflow:true });
  assert.deepEqual(preview.moves, [{ id:b, from:360, to:610 }, { id:c, from:720, to:970 }]);
  assert.deepEqual(read(), saved);
  edit(s => { s[c].isLocked = true; });
  const locked = read();
  assert.deepEqual((await grow({ dryRun:true, reflow:true })).issues, ['locked-frame:'+c]);
  await assert.rejects(grow({ reflow:true }), /locked-frame/);
  await assert.rejects(grow({ reflow:true, expectedRevision:preview.revision }), /conflict/i);
  assert.deepEqual(read(), locked);
  edit(s => { s[c].isLocked = false; });
  const revision = read().revision;
  assert.deepEqual((await grow({ reflow:true })).moves, preview.moves);
  const after = read();
  assert.equal(after.revision, revision+1);
  assert.deepEqual(after.snapshot.store[other], saved.snapshot.store[other]);
  assert.deepEqual([b,c].map(id => after.snapshot.store[id].y), [610,970]);
  await grow({ reflow:true, h:2400 });
  assert.deepEqual([b,c].map(id => read().snapshot.store[id].y), [2560,2920]);
});

test('reflow leaves existing gaps and refuses a cascade across columns', async t => {
  const { change, read } = await fixture(t);
  const add = async (x,y,w=480) => (await change('frame_create', { ...frame,x,y,w })).frameId;
  await add(0,-232);
  const frameId = await add(0,0);
  await add(0,360,1100);
  await add(620,720);
  await change('frame_update', {frameId,w:481});
  const before = read();
  await assert.rejects(change('frame_update',{frameId,h:450,reflow:true}),/cross-column/);
  assert.deepEqual(read(),before);
});

test('manual collision preview and commit agree. Fitting grows around boxes and stickies in one save', async t => {
  const { change, read, panels } = await fixture(t);
  panels.active = () => [{ boardId, panelId: 'test' }];
  panels.command = async (_t,_id,msg) => ({value:msg.requests.map(()=>({w:100,h:28}))});
  const { frameId } = await change('board_draw',{ frame,items:[box] });
  const before = read();
  const draw = args => change('board_draw',args);
  const collision = {frame:{...frame,x:220,y:105},items:[box]};
  assert.deepEqual((await draw({...collision,dryRun:true})).warnings,['frame-overlap']);
  await assert.rejects(draw(collision),/frame-overlap/);
  await assert.rejects(draw({frameId,items:[box],fit:true}),/child-overlap/);
  await assert.rejects(draw({frameId,items:[{...box,x:-10,y:240}],fit:true}),/outside-frame/);
  const args = { frameId, items:[{type:'notes',x:40,y:210,rows:[['Verify']]},{...box,x:280,y:230,w:400,h:150}] };
  const preview = await draw({...args,dryRun:true});
  assert.deepEqual(preview.warnings,[]);
  assert.deepEqual(read(),before);
  const result = await draw(args);
  assert.equal(result.revision,before.revision+1);
  assert.deepEqual(result.frameBounds,preview.frameBounds);
  assert.deepEqual(result.frameBounds,{x:0,y:0,w:720,h:450});
});

test('relative placement uses final size in four directions, rejects occupied destinations and ambiguous inputs', async t => {
  const { change, read, panels } = await fixture(t);
  panels.active = () => [{ boardId, panelId:'test' }];
  panels.command = async (_t,_id,msg) => ({value:msg.requests.map(()=>({w:100,h:28}))});
  const {frameId:anchor} = await change('frame_create',frame);
  const relative = side => ({anchor,side});
  for (const [side,x,y] of [['above',0,-340],['below',0,360],['leftOf',-500,0],['rightOf',560,0]]) {
    const args = { frame:{name:side, w:100,h:100,relative:relative(side)}, fit:true, items:[box] };
    const {frameBounds} = await change('board_draw', args);
    assert.deepEqual(frameBounds,{x,y,w:420,h:180});
    const saved = read();
    await assert.rejects(change('board_draw',args),/frame-overlap/);
    assert.deepEqual(read(),saved);
  }
  await assert.rejects(change('frame_create',{...frame,relative:relative('below')}),/relative placement or/);
  await assert.rejects(change('board_diagram',{frame:'Flow',relative:relative('below'),diagram:{steps:['A']}}),/frame-overlap/);
});

test('automatic presence renews for 12s, skips pinned reads and gives explicit leases priority', t => {
  t.mock.timers.enable({apis:['Date','setTimeout']});
  const events = [], clients = new Map(), hub = activityHub(clients);
  const ws = {readyState:1,bufferedAmount:0,send:msg=>events.push(JSON.parse(msg).activity)};
  const client = {ticket:{thread:'test'},boardId,activity:true};
  const store = {read:()=>({revision:2,snapshot:{store:{a:{typeName:'shape'}}}})};
  let mark;
  const agent = registerActivity((_name,_desc,_shape,fn)=>{mark=fn},store,'test',hub,z.string());
  const task = { boardId, state:'working', shapeIds:['a'], label:'Editing' };
  assert.equal(mark(task).reason,'NO_VIEWER');
  clients.set(ws,{...client,activity:false,legacy:true});
  assert.equal(mark(task).reason,'OUTDATED_VIEWER');
  clients.set(ws,{...client,activity:false});
  assert.equal(mark(task).reason,'NOT_SUBSCRIBED');
  clients.set(ws,client);
  ws.bufferedAmount = 100000;
  assert.equal(mark(task).reason,'DELIVERY_FAILED');
  ws.bufferedAmount = 0;
  const read = args => agent.updated('board_read',args,{boardId,revision:2,shapes:[{id:'a'}]});
  read({frameId:'b'});
  assert.equal(events.length,0);
  mark({boardId,state:'clear'});
  read({frameId:'a',revision:2});
  read({compact:true});
  assert.equal(events.length,1);
  read({frameId:'a'});
  assert.equal(events.at(-1).ttl,12000);
  t.mock.timers.tick(10000);
  read({scope:'selection'});
  t.mock.timers.tick(3000);
  hub.replay(ws,client);
  assert.equal(events.at(-1).ttl,9000);
  t.mock.timers.tick(9001);
  hub.replay(ws,client);
  assert.equal(events.length,4);
  agent.close();
});

test('code edits and additions can reflow the stack and preview without writing', async t => {
  const {change,read} = await fixture(t);
  const item = {type:'code',x:40,y:40,code:'type ID = string',language:'typescript'};
  const {frameId,shapeIds:[shapeId]} = await change('board_draw',{frame,items:[item]});
  const lower = await change('frame_create',{name:'Next',relative:{anchor:frameId,side:'below'},w:480,h:200});
  const saved = read();
  const changes = [{shapeId,code:(item.code+'\n').repeat(22)}];
  await assert.rejects(change('board_edit',{changes}),/frame-overlap/);
  const preview = await change('board_edit',{changes,dryRun:true,reflow:true});
  assert.equal(preview.plans[0].moves[0].id,lower.frameId);
  assert.deepEqual(read(),saved);
  const done = await change('board_edit',{changes,reflow:true});
  assert.deepEqual(done.plans, preview.plans);
  const addition = await change('board_draw',{frameId,items:[{...item,y:900}],reflow:true});
  assert.equal(addition.moves[0].id,lower.frameId);
  assert.equal(read().snapshot.store[lower.frameId].y,addition.frameBounds.h+160);
});

test('nested and rotated frames can grow without moving unrelated page frames', async t => {
  const { change, read, edit } = await fixture(t);
  const {frameId: parentFrameId} = await change('frame_create', {...frame,w:2000,h:3000});
  const {frameId} = await change('frame_create', {...frame,parentFrameId,x:20,y:120});
  await change('frame_update',{frameId,h:300});
  const code = {type:'code',x:40,y:40,code:'a',language:'typescript'};
  const {shapeIds:[shapeId]} = await change('board_draw',{frameId,items:[code]});
  await change('board_edit',{changes:[{shapeId,code:'x\n'.repeat(40)}]});
  await change('board_draw',{frameId,items:[{...code,y:1250}]});
  await change('board_draw',{frameId,items:[{...box,y:1800}]});
  assert.equal(read().snapshot.store[frameId].props.h,1940);
  assert.equal(read().snapshot.store[parentFrameId].props.h,3000);
  await assert.rejects(change('frame_update',{frameId,h:2000,reflow:true}),/unrotated page frame/);
  edit(records => { records[parentFrameId].rotation = 0.3; });
  await change('frame_update',{frameId:parentFrameId,h:3100});
  assert.equal(read().snapshot.store[parentFrameId].props.h,3100);
});

test('offline growth ignores distant text, arrows and old overlaps but checks the new area', async t => {
  const { change,read } = await fixture(t);
  const {frameId} = await change('frame_create',frame);
  await change('board_draw',{items:[
    {type:'text',text:'Legend',x:5000,y:5000},
    {type:'arrow',x:5000,y:5100,x2:5500,y2:5100},
    {...box,x:400,y:40},
    {...box,x:400,y:340},
  ]});
  await change('frame_update',{frameId,h:300});
  await assert.rejects(change('frame_update',{frameId,h:400}),/obstructed/);
  await assert.rejects(change('board_draw',{frame:{...frame,x:4900,y:4900},items:[box]}),/live panel/);
  await change('board_draw',{frame:{...frame,y:9000},items:[box]});
  const diagram = await change('board_diagram',{frame:'Steps',diagram:{steps:['A','B']},x:2000,y:0});
  await change('board_draw',{frameId:diagram.frameId,items:[{...box,y:diagram.bounds.h+40}]});
  assert.equal(read().snapshot.store[diagram.frameId].props.h,diagram.bounds.h+180);
});

test('explicit origins allow a short gap. All creation tools reject collisions by default', async t => {
  const { change,read } = await fixture(t);
  const {frameId} = await change('frame_create',frame);
  const saved = read();
  await assert.rejects(change('frame_create',frame), /frame-overlap/);
  await assert.rejects(change('board_draw',{frame,items:[box]}), /frame-overlap/);
  await assert.rejects(change('board_diagram',{x:0,y:0,frame:'Steps',diagram:{steps:['A']}}), /frame-overlap/);
  assert.deepEqual(read(),saved);
  await change('board_draw',{frame:{...frame,y:280},items:[box]});
  await change('frame_update',{frameId,h:201});
  await assert.rejects(change('frame_update',{frameId,h:281}), /frame-overlap/);
});

test('targeted reads on other boards cannot evict an explicit lease', () => {
  const events = [], clients = new Map(), hub = activityHub(clients);
  clients.set({readyState:1,bufferedAmount:0,send:msg=>events.push(JSON.parse(msg).activity)},
    {ticket:{thread:'test'},boardId,activity:true});
  const store = {read:()=>({revision:2,snapshot:{store:{a:{typeName:'shape'}}}})};
  let mark;
  const agent = registerActivity((_name,_desc,_shape,fn)=>{mark=fn},store,'test',hub,z.string());
  const task = {state:'working',shapeIds:['a'],label:'Editing'};
  mark({...task,boardId});
  for (let i=0;i<12;i++) agent.updated('board_read',{frameId:'x'},{boardId:'board'+i,revision:2});
  for (let i=0;i<7;i++) mark({...task,boardId:'explicit'+i});
  agent.updated('board_read',{frameId:'x'},{boardId:'last',revision:2});
  assert.deepEqual(events.map(e=>e.state),['working']);
  assert.equal(mark({state:'finish',boardId}).sent,1);
  agent.close();
});

test('editing code in two frames permits reflow when only one grows', async t => {
  const { change } = await fixture(t);
  const draw = () => change('board_draw',{frame:{name:'Code',w:600,h:260},
    items:[{type:'code',x:40,y:40,code:'x'}]});
  const first = await draw(), second = await draw();
  const {plans} = await change('board_edit',{reflow:true,changes:[
    {shapeId:first.shapeIds[0],code:'x\n'.repeat(40)},
    {shapeId:second.shapeIds[0],code:'y'},
  ]});
  assert.equal(plans[0].moves[0].id,second.frameId);
});

test('existing frame overlaps permit growth only where the shared area does not expand', async t => {
  const { change, read } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { frameId: top } = await change('frame_create', { ...frame, x:100, y:-150, allowOverlap:true });
  const before = read();
  const resize = args => change('frame_update', { frameId, ...args });
  const preview = await resize({ h:205, dryRun:true });
  assert.deepEqual(preview.issues, []);
  assert.deepEqual(read(), before);
  await resize({ h:205 });
  assert.equal(read().snapshot.store[frameId].props.h, 205);
  assert.deepEqual(read().snapshot.store[top], before.snapshot.store[top]);
  const saved = read();
  assert.deepEqual((await resize({ w:500, dryRun:true })).issues, ['frame-overlap:' + top]);
  await assert.rejects(resize({ w:500, reflow:true }), /frame-overlap/);
  await assert.rejects(resize({ w:500, h:250 }), /frame-overlap/);
  assert.deepEqual(read(), saved);
});
