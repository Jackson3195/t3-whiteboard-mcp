import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { validateReplacement } from '../server/document.mjs';
import { auth } from '../review/v010/cases.mjs';
import { label } from '../shared/selection.mjs';

const boardId = 'default';
const { frame, ...diagram } = auth;
const branch = { addNodes: { lock: 'Lock account' }, addEdges: [['failure','lock','Three attempts']] };
async function flow(t) {
  const f = await fixture(t);
  const { frameId } = await f.change('board_diagram', { frame, diagram });
  const patch = (patch, dryRun = false) => f.change('board_diagram', { frameId, patch, dryRun });
  const nodes = () => Object.values(f.read().snapshot.store).filter(s => s.type === 'geo');
  return { ...f, frameId, patch, nodes };
}

test('patch adds a bound branch in one revision without moving existing cards', async t => {
  const { nodes, change, patch, frameId, read, call } = await flow(t);
  const login = nodes().find(n => n.meta.whiteboardNode === 'login');
  assert(login);
  await change('board_move', { shapeIds: [login.id], dx: 8, dy: 0 });
  await change('board_edit', { changes: [{ shapeId: login.id, color: 'green' }] });
  const before = read();
  const plan = await patch(branch, true);
  assert.deepEqual(read(), before);
  assert.equal(plan.dryRun, true);
  const saved = await patch(branch);
  assert.deepEqual(saved.bounds, plan.bounds);
  assert.equal(saved.revision, before.revision + 1);
  assert.equal(saved.frameId,frameId);
  const after = read();
  validateReplacement(after.snapshot);
  for (const s of Object.values(before.snapshot.store)) if (s.id !== frameId) assert.deepEqual(after.snapshot.store[s.id],s);
  const detail = await call('board_read', { boardId, frameId });
  assert.equal(detail.shapes.length,10);
  assert.equal(detail.bindings.length,10);
  assert(detail.shapes.some(s=>s.nodeKey==='lock'));
  assert.equal((await patch(branch)).unchanged,true);
  assert.deepEqual(read(),after);
  await patch({removeNodes:['lock']});
  assert.equal(nodes().length,4);
  validateReplacement(read().snapshot);
});

test('relabel legacy shape IDs, detect ambiguous keys and reject stale or unsafe patches', async t => {
  const { read, nodes, edit, frameId, raw, patch, panels } = await flow(t);
  const [a,b] = nodes();
  edit(s => { s[a.id].meta={}; s[b.id].meta={}; });
  await patch({relabel:{[a.id]:'Updated'}});
  assert.equal(label(read().snapshot.store[a.id]),'Updated');
  edit(s=>{s[a.id].meta.whiteboardNode='copy';s[b.id].meta.whiteboardNode='copy';});
  const attempt = async (patch, expectedRevision=read().revision) => {
    const before = read();
    const result = await raw('board_diagram',{boardId,frameId,patch,expectedRevision});
    assert(result.isError);
    assert.deepEqual(read(),before);
    return result.structuredContent;
  };
  const duplicate=await attempt({relabel:{copy:'oops'}});
  assert.equal(duplicate.error,'AMBIGUOUS_NODE');
  assert.deepEqual(duplicate.candidates.sort(),[a.id,b.id].sort());
  assert.equal((await attempt(branch,1)).error,'REVISION_CONFLICT');
  await attempt({addEdges:[[a.id,'missing']]});
  edit(s=>{s[a.id].isLocked=true;});
  await attempt({removeNodes:[a.id]});
  panels.active=()=>[{boardId,unsaved:true}];
  assert.equal((await attempt(branch)).error,'UNSAVED_CHANGES');
});

test('code keeps source exact on read, edit and growth in a frame', async t=>{
  const {change,read,call}=await fixture(t);
  const code='  interface X {\n\ttext: string\n}\n\n';
  const {frameId,shapeIds:[id]}=await change('board_draw',{frame:{name:'TS',x:0,y:0,w:64,h:64},
    items:[{type:'code',language:'typescript',code,x:40,y:40,filename:'x.ts',highlightLines:[2]}]});
  const compact=async()=> (await call('board_read',{boardId,frameId,type:'code'})).shapes[0];
  assert.equal((await compact()).code,code);
  const longer=code.repeat(22);
  await change('board_edit',{changes:[{shapeId:id,code:longer,lineNumbers:false}]});
  const block=await compact();
  assert.equal(block.code,longer);
  assert.equal(block.language,'typescript');
  assert.equal(block.lineNumbers,false);
  const {snapshot}=read();
  assert(snapshot.store[frameId].props.h>=block.h+block.y);
  validateReplacement(snapshot);
  assert.equal((await change('board_edit',{changes:[{shapeId:id,code:longer}]})).unchanged,true);
});

test('retry cycles can be laid out and repeated edits are no-ops', async t=>{
  const {change,frameId,read,nodes}=await flow(t);
  const before=read();
  await change('board_layout',{frameId,mode:'flow-down',dryRun:true});
  const [a]=nodes();
  assert.equal((await change('board_edit',{changes:[{shapeId:a.id,color:a.props.color}]})).unchanged,true);
  assert.deepEqual(read(),before);
});

test('legacy bound flow accepts shape IDs and removes only the selected arrow and its bindings', async t=>{
  const {read,patch,nodes,edit}=await flow(t);
  const [a,b]=nodes();
  edit(s=>{for(const n of nodes()) s[n.id].meta={};});
  await patch({addNodes:{next:'Continue'},addEdges:[[a.id,'next']]});
  const record=()=>Object.values(read().snapshot.store);
  const next=nodes().find(n=>n.meta.whiteboardNode==='next');
  const arrow=record().find(r=>r.toId===next.id).fromId;
  await patch({removeEdges:[arrow]});
  assert(!record().some(r=>r.id===arrow || r.fromId===arrow));
  assert.deepEqual(read().snapshot.store[b.id].props,b.props);
  assert(nodes().some(s=>s.id===next.id));
  validateReplacement(read().snapshot);
});

test('reject out-of-frame references, external bindings and a draft arriving during measurement',async t=>{
  const {read,patch,change,edit,panels}=await flow(t);
  const {shapeIds:[other]}=await change('board_draw',{items:[{type:'box',text:'outside',x:2000,y:0,w:60,h:60}]});
  const before=read();
  await assert.rejects(patch({addEdges:[['login',other]]}),/Unknown node/);
  panels.active=()=>[{boardId}];
  panels.command=async(_thread,_panel,{requests})=>{
    panels.active=()=>[{boardId,unsaved:true}];
    return {value:requests.map(()=>({w:80,h:30}))};
  };
  await assert.rejects(patch(branch),/unsaved/);
  assert.deepEqual(read(),before);
  panels.active=()=>[];
  edit(s=>{Object.values(s).find(r=>r.typeName==='binding').toId=other;});
  const snapshot=read();
  await assert.rejects(patch(branch),/boundary/);
  assert.deepEqual(read(),snapshot);
});

test('code preflight is offline, invalid code options and blocked refits leave no changes',async t=>{
  const {read,change,patch}=await flow(t);
  const before=read();
  const item={type:'code',code:'let ok = true;',x:0,y:0};
  await change('board_draw',{items:[item],dryRun:true});
  for (const extra of [{code:'x'.repeat(32001)},{language:'unrecognized'},{highlightLines:[0]}]) {
    await assert.rejects(change('board_draw',{items:[{...item,...extra}]}));
  }
  await assert.rejects(patch({relabel:{validate:'A very long question\n'.repeat(50)}}),/Cannot fit/);
  assert.deepEqual(read(),before);
});
