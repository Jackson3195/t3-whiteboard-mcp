import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { label } from '../shared/selection.mjs';

const frame = (x,y,w=420,h=180) => ({name:'Section',x,y,w,h});
const card = (x=40,y=40,w=220,h=90,text='Check policy') => ({type:'box',x,y,w,h,text});
const code = {type:'code',language:'typescript',code:'const retries = 3\nreturn retries',highlightLines:[2]};
const boardId = 'default';

test('inspection separates measured problems from missing coverage without touching the board', async t => {
  const {change,read,call}=await fixture(t);
  const {frameId}=await change('board_draw',{frame:frame(0,0),fit:false,items:[
    card(),card(180,80,140,42,'This is too long for one small box'),card(40,166,260,70),
    {type:'text',x:0,y:0,text:'Heading'}]});
  await change('frame_create',frame(0,200));
  await change('board_draw',{items:[{type:'text',x:0,y:-200,text:'Page title'}]});
  const saved=read();
  const r=await call('board_inspect');
  assert.deepEqual(r.issues.map(i=>i.kind).sort(),['frame-gap','outside-frame','overlap','possible-text-clip']);
  assert.equal(r.unmeasured,2);
  assert.equal((await call('board_inspect',{frameIds:[frameId]})).unmeasured,1);
  assert.deepEqual(read(),saved);
});

test('repair is explicit, scoped, atomic, repeatable and refuses unrelated obstacles and drafts', async t => {
  const {change,read,edit,panels}=await fixture(t);
  const {frameId:a}=await change('board_draw',{frame:frame(0,0),items:[card(40,40,220,175)],fit:false});
  const {frameId:b}=await change('frame_create',frame(0,200));
  const {frameId:c}=await change('frame_create',frame(520,0));
  const repair=(mode,frameIds=[a,b],extra={})=>change('board_repair',{mode,frameIds,...extra});
  const saved=read();
  await assert.rejects(repair('apply',[a]),/unselected/);
  const plan=await repair();
  assert.deepEqual(read(),saved);
  assert.equal(plan.dryRun,true);
  assert.equal(plan.unchanged,undefined);
  assert.equal(plan.moves[0].h,255);
  assert.equal(plan.moves[1].y,415);
  const result=await repair('apply');
  assert.deepEqual(result.moves,plan.moves);
  assert.equal(result.revision,saved.revision+1);
  assert.deepEqual(read().snapshot.store[c],saved.snapshot.store[c]);
  assert((await repair('apply')).unchanged);
  await assert.rejects(repair('apply',[a,b],{expectedRevision:saved.revision}),/conflict/i);
  edit(s=>{s[b].isLocked=true;s[b].y=200;});
  const locked=read();
  await assert.rejects(repair('apply'),/Locked/);
  panels.active=()=>[{boardId,unsaved:true}];
  await assert.rejects(repair('preview'),/unsaved/);
  assert.deepEqual(read(),locked);
});

test('repair never cascades into new or marginally overlapping columns',async t=>{
  const {change,read,edit}=await fixture(t);
  const {frameId:a}=await change('board_draw',{frame:frame(0,0),items:[card(40,40,520)],fit:false});
  const {frameId:b}=await change('frame_create',frame(500,0));
  for (const x of [500,410]){
    edit(s=>{s[b].x=x;});
    const saved=read();
    await assert.rejects(change('board_repair',{frameIds:[a,b],mode:'apply'}),/Ambiguous/);
    assert.deepEqual(read(),saved);
  }
});

test('relative placement skips a sibling, fits the parent, and moves lower frames only if requested',async t=>{
  const {change,read}=await fixture(t);
  const {shapeIds:[anchor]}=await change('board_draw',{frame:frame(0,0,900,240),items:[card(40,40,200),card(280,40)]});
  const {frameId:b}=await change('frame_create',frame(0,400));
  const item={...code,code:'x\n'.repeat(15)+'y',relative:{anchor,side:'rightOf'}};
  const draw=extra=>change('board_draw',{items:[item],...extra});
  const saved=read();
  await assert.rejects(draw(),/frame-overlap/);
  await assert.rejects(draw({items:[{...item,x:1}]}));
  await assert.rejects(draw({frameId:b}));
  await assert.rejects(draw({items:[{...item,relative:{anchor:b,side:'rightOf'}}]}),/child of a page frame/);
  const plan=await draw({dryRun:true,reflow:true});
  assert.deepEqual(read(),saved);
  const result=await draw({reflow:true});
  assert.deepEqual(result.moves,plan.moves);
  assert.equal(read().snapshot.store[result.shapeIds[0]].x,540);
  assert.equal(read().snapshot.store[b].y,708);
});

test('exact edits preserve code, reject ambiguity, guard highlights, and allow unchanged bounds next to connectors',async t=>{
  const {change,read}=await fixture(t);
  const {shapeIds:[shapeId]}=await change('board_draw',{frame:frame(0,0,1400,300),items:[
    {...code,x:40,y:40},{...card(430),key:'a'},{...card(820),key:'b'},{type:'connector',from:'a',to:'b'}]});
  const replace=(find,replacement,extra={})=>change('board_edit',{changes:[{shapeId,replace:{find,replacement},...extra}]});
  const before=read();
  for(const find of ['retries','absent','']) await assert.rejects(replace(find,''));
  await assert.rejects(replace('3','4',{code:'other'}));
  await assert.rejects(replace('return retries','return\n retries'),/highlightLines/);
  await assert.rejects(replace('3','x'.repeat(60)));
  assert.deepEqual(read(),before);
  await replace('3','$&');
  assert.equal(label(read().snapshot.store[shapeId]),'const retries = $&\nreturn retries');
  assert((await replace('$&','$&')).unchanged);
  assert.equal(read().revision,before.revision+1);
});

test('mixed flow keeps code, locked notes and bindings intact, rejects annotation edits',async t=>{
  const {change,read,call,edit}=await fixture(t);
  const {frameId}=await change('board_diagram',{frame:'Login',diagram:{nodes:{a:'Start',b:'Failure'},edges:[['a','b']]}});
  const {shapeIds:[sticky,block]}=await change('board_draw',{frameId,items:[
    {type:'notes',x:48,y:630,rows:[['Retry policy']]},{...code,x:410,y:650}]});
  edit(s=>{s[sticky].isLocked=true;});
  const saved=read();
  const update=patch=>change('board_diagram',{frameId,patch});
  await assert.rejects(update({removeNodes:[sticky]}),/annotation/);
  await assert.rejects(update({addEdges:[['a',block]]}),/annotation/);
  await update({addNodes:{lock:'Lock'},addEdges:[['b','lock','3 attempts']]});
  const graph=await call('board_read',{boardId,view:'graph',frameId});
  assert.equal(graph.patchable,true);
  assert.equal(graph.edges.length,2);
  const result=read();
  for(const [id,value] of Object.entries(saved.snapshot.store)) if(id!==frameId) assert.deepEqual(result.snapshot.store[id],value);
});

test('v0.15 code grows past its own bound arrow but neither edit path can cover another card',async t=>{
  const {change,read,edit}=await fixture(t);
  const {shapeIds:[shapeId,other,arrow]}=await change('board_draw',{frame:frame(0,0,1200,500),items:[
    {...card(),key:'a'}, {...card(760),key:'b'}, {type:'connector',from:'a',to:'b'}]});
  const {shapeIds:[block]}=await change('board_draw',{items:[{...code,x:0,y:2000}]});
  edit(s=>{
    s[shapeId].props=s[block].props;
    s[shapeId].meta=s[block].meta;
    delete s[block];
  });
  const update=patch=>change('board_edit',{changes:[{shapeId,...patch}]});
  await update({replace:{find:'3',replacement:'123456789012345678901234567890'}});
  const saved=read();
  assert(saved.snapshot.store[shapeId].props.w>340);
  assert(Object.values(saved.snapshot.store).some(b=>b.fromId===arrow && b.toId===shapeId));
  await assert.rejects(update({replace:{find:'const',replacement:'x'.repeat(80)}}),/growth blocked/);
  await assert.rejects(update({code:'x'.repeat(90)+'\nreturn retries'}),/growth blocked/);
  await assert.rejects(update({code:'// moved\nreturn\n retries'}),/highlightLines/);
  assert.deepEqual(read(),saved);
  assert(saved.snapshot.store[other]);
});

test('v0.15 saved inspection retains geometry during a busy or dirty viewer',async t=>{
  const {change,panels,call,read}=await fixture(t);
  await change('board_draw',{frame:frame(0,0),fit:false,items:[card(300)]});
  const saved=read();
  for (const reason of ['Panel busy. Finish editing or dragging first.', 'Panel has unsaved edits.']) {
    panels.active=()=>[{boardId,unsaved:reason.includes('unsaved')}];
    panels.command=async()=>{throw Error(reason);};
    const report=await call('board_inspect');
    assert.equal(report.revision,saved.revision);
    assert.equal(report.issues[0].kind,'outside-frame');
    assert.equal(report.unmeasured,0);
    assert.deepEqual(read(),saved);
  }
});
