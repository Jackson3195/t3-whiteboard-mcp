import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../../test/fixture.mjs';
import { auth, todo } from '../../v010/cases.mjs';
import { path } from '../../../shared/connectors.mjs';
import { center, overlaps } from '../../../server/flow.mjs';
import { label } from '../../../shared/selection.mjs';
import { appendPhase, expandLane, bytes, project, stage, mixed, rect, hits, asCode, rightOf } from './prototypes.mjs';

async function draw(f, {frame,...diagram}) {
  return (await f.change('board_diagram',{frame,diagram})).frameId;
}

function trial(name, baseline, proposal) {
  console.log(name, JSON.stringify({baseline:bytes(baseline),proposal:bytes(proposal),
    reduction:Math.round(1000*(1-bytes(proposal)/bytes(baseline)))/10+'%'}));
}
const branch = {addNodes:{lock:'Lock account'},addEdges:[['failure','lock','Three attempts']]};
const boardId = 'default';
const byKey = (doc,key) => doc.shapes.find(s=>s.meta.whiteboardNode===key);
const code = {type:'code',code:'export const maxAttempts = 3;\n',filename:'auth.ts',language:'typescript'};

test('read a logical graph with addressable edges, preserve duplicate keys and reject missing binding', async t=>{
  const f=await fixture(t), frameId=await draw(f,auth);
  const before=f.read();
  const compact=await f.call('board_read',{boardId,frameId});
  const graph=project(before,frameId);
  assert.deepEqual(graph.nodes,auth.nodes);
  assert.deepEqual(graph.edges.map(([a,b,v])=>[a,b,v]).sort(),auth.edges.map(([a,b,v=''])=>[a,b,v]).sort());
  assert.deepEqual(f.read(),before);
  trial('login read',compact,graph);
  const retry = graph.edges.find(e=>e[2]==='Retry')[3];
  await f.change('board_diagram',{frameId,patch:{removeEdges:[retry]}});
  assert.equal(project(f.read(),frameId).edges.length,3);
  const [a,b,c] = stage(f).children(frameId).filter(s=>s.type==='geo');
  f.edit(records=>{
    records[a.id].meta.whiteboardNode='duplicate';
    records[b.id].meta.whiteboardNode='duplicate';
    delete records[c.id].meta.whiteboardNode;
  });
  const copy=project(f.read(),frameId);
  for (const s of [a,b,c]) assert(Object.hasOwn(copy.nodes,s.id));
  assert.equal(Object.keys(copy.nodes).length,4);
  await f.change('board_diagram',{frameId,patch:{relabel:{[a.id]:'Edited'}}});
  assert.equal(project(f.read(),frameId).nodes[a.id],'Edited');
  f.edit(records=>{delete records[Object.values(records).find(r=>r.typeName==='binding').id];});
  assert.throws(()=>project(f.read(),frameId),/Incomplete/);
});

test('read 100 nodes and 99 edges with no client-side join', async t=>{
  const f=await fixture(t);
  const keys=Array.from({length:100},(_,i)=>'step'+i);
  const nodes=Object.fromEntries(keys.map((k,i)=>[k,'Task '+i]));
  const edges=keys.slice(1).map((k,i)=>[keys[i],k]);
  const frameId=await draw(f,{frame:'Chain',nodes,edges});
  const compact=await f.call('board_read',{boardId,frameId});
  const graph=project(f.read(),frameId);
  assert.deepEqual(graph.nodes,nodes);
  assert.deepEqual(graph.edges.map(e=>e.slice(0,2)).sort(),edges.sort());
  trial('100 node read',compact,graph);
});

test('mixed frame keeps original sticky, code and bound flow while clearing obstructed placement', async t=>{
  const f=await fixture(t), frameId=await draw(f,auth);
  const fail=byKey(stage(f),'failure');
  const {shapeIds:[noteId,codeId]}=await f.change('board_draw',{frameId,items:[
    {type:'notes',x:fail.x,y:fail.y+240,rows:[['Verify lockout policy']]},
    {...code,x:fail.x+400,y:fail.y+400}
  ]});
  f.edit(s=>{s[noteId].isLocked=true;});
  const before=f.read();
  await assert.rejects(f.change('board_diagram',{frameId,patch:branch}),/only unrotated cards/);
  assert.deepEqual(f.read(),before);
  const calls=[];
  const doc=stage({...f,call:async (name,args)=>{
    const result=await f.call(name,args);
    calls.push({name,requestBytes:bytes(args),responseBytes:bytes(result)});
    return result;
  }});
  await assert.rejects(mixed(doc,frameId,{removeNodes:[noteId]}),/not a flow node/);
  await mixed(doc,frameId,branch);
  const {revision}=await doc.save();
  assert.equal(revision,before.revision+1);
  assert.deepEqual(calls.map(c=>c.name),['board_update']);
  console.log('mixed transport',JSON.stringify({calls,proposedPatchBytes:bytes({boardId,frameId,expectedRevision:before.revision,patch:branch})}));
  const after=stage(f);
  for (const [id,s] of Object.entries(before.snapshot.store)) {
    if(id!==frameId) assert.deepEqual(after.records[id],s);
  }
  const node=byKey(after,'lock');
  const graph=project(f.read(),frameId);
  assert.equal(graph.annotations.length,2);
  assert.deepEqual(graph.locked,[noteId]);
  assert.equal(graph.edges.length,5);
  const edge=after.records[graph.edges.find(([a,b])=>a==='failure' && b==='lock')[3]];
  const curve=path(center(rect(fail)),center(rect(node)),edge.props.bend);
  for (const id of [noteId,codeId]) {
    const b=rect(after.records[id]);
    assert(!overlaps(rect(node),b));
    assert(!curve.hits(b,12));
  }
  console.log('mixed patch',JSON.stringify({revisionDelta:revision-before.revision,kept:Object.keys(before.snapshot.store).length-1,
    added:Object.keys(after.records).length-Object.keys(before.snapshot.store).length,bend:edge.props.bend}));
  // Trying to add a binding to a protected annotation must not rewrite it.
  const linked=stage(f);
  linked.bindings.find(b=>b.fromId===edge.id).toId=codeId;
  await assert.rejects(mixed(linked,frameId,branch),/Bound annotation/);
  assert.throws(()=>project(linked,frameId),/non-card binding/);
  const stale=stage(f);
  await mixed(stale,frameId,{relabel:{lock:'Suspend account'}});
  await f.change('board_edit',{changes:[{shapeId:codeId,filename:'new.ts'}]});
  await assert.rejects(stale.save(),/conflict/);
  const dirty=stage(f);
  await mixed(dirty,frameId,{removeNodes:['lock']});
  f.panels.active=()=>[{boardId,unsaved:true}];
  await assert.rejects(dirty.save(),/unsaved/);
  assert.equal(byKey(stage(f),'lock').id,node.id);
});

test('search for code by filename and preview a match without returning the entire source',async t=>{
  const f=await fixture(t);
  const {shapeIds:[id]}=await f.change('board_draw',{items:[{...code,x:0,y:0,code:code.code+'// guard\n'.repeat(1000)}]});
  const filename=await f.call('board_read',{boardId,search:'auth.ts'});
  assert.equal(filename.shapes.length,0);
  assert.equal(hits(f.read(),'auth.ts').results[0][0],id);
  const compact=await f.call('board_read',{boardId,search:'MaxAttempts'});
  const preview=hits(f.read(),'MaxAttempts');
  assert.equal(preview.results[0][0],id);
  assert(preview.results[0][3].length<=72);
  trial('source search',compact,preview);
});

test('plain text to code preserves stored characters and identity, including author whitespace',async t=>{
  const f=await fixture(t);
  const text='  export interface Result {\n\tok: boolean;\n}\n';
  const {shapeIds:[id]}=await f.change('board_draw',{items:[{type:'text',x:72,y:80,text}]});
  assert.equal(label(f.read().snapshot.store[id]),text.trim());
  await f.change('board_edit',{changes:[{shapeId:id,text}]});
  const before=f.read();
  await assert.rejects(f.change('board_edit',{changes:[{shapeId:id,language:'typescript'}]}),/Code settings/);
  const doc=stage(f);
  asCode(doc,id,'typescript');
  await doc.save();
  const [block]=(await f.call('board_read',{boardId,type:'code'})).shapes;
  assert.equal(block.id,id);
  assert.equal(block.code,text);
  assert.equal(block.language,'typescript');
  for (const k of ['index','x','y','parentId']) assert.equal(f.read().snapshot.store[id][k],before.snapshot.store[id][k]);
});

test('rightOf skips existing card and grows the frame',async t=>{
  const f=await fixture(t);
  const card={type:'box',text:'Task',w:200,h:80};
  const {frameId,shapeIds:[anchor]}=await f.change('board_draw',{frame:{name:'Tasks',x:0,y:0,w:520,h:180},items:[
    {...card,x:40,y:40},{...card,x:280,y:40}
  ]});
  await assert.rejects(f.change('board_draw',{frameId,items:[{...card,rightOf:anchor}]}));
  const doc=stage(f);
  const id=rightOf(doc,anchor,card);
  await doc.save();
  const after=stage(f);
  assert.equal(after.records[id].x,520);
  assert.equal(after.records[frameId].props.w,760);
  assert(after.children(frameId).filter(s=>s.id!==id).every(s=>!overlaps(rect(s),rect(after.records[id]))));
});

test('neighbour movement needs explicit permission and unchanged positions',async t=>{
  const f=await fixture(t);
  const frameId=await draw(f,{frame:'Review',nodes:{a:'Open',b:'Review',c:'Approve'},edges:[['a','b'],['b','c']]});
  const start=stage(f);
  const text=Array.from({length:17},(_,i)=>'Policy check '+(i+1)).join('\n');
  await assert.rejects(f.change('board_diagram',{frameId,patch:{relabel:{a:text}}}),/Cannot fit/);
  const b=byKey(start,'b'),c=byKey(start,'c');
  const allowed=new Map([b,c].map(s=>[s.id,{x:s.x,y:s.y}]));
  const trial=stage(f);
  trial.records[b.id].y+=5;
  await assert.rejects(expandLane(trial,frameId,'a',text,allowed),/Manual neighbour/);
  await assert.rejects(expandLane(stage(f),frameId,'a',text,new Map()),/Manual neighbour/);
  const safe=stage(f);
  const result=await expandLane(safe,frameId,'a',text,allowed);
  assert.equal(result.moved.length,2);
  await safe.save();
  const after=stage(f),a=byKey(after,'a');
  assert.equal(label(a),text);
  assert(!overlaps(rect(a),rect(after.records[b.id])));
  assert(!overlaps(rect(after.records[b.id]),rect(after.records[c.id])));
  assert.deepEqual(after.bindings,start.bindings);
  console.log('relabeled chain',JSON.stringify({moved:result.moved.map(m=>m.dy),height:result.bounds.h}));
});

test('append a phase using a pristine reference, refuse manual edits and changed dimensions',async t=>{
  const f=await fixture(t);
  const frameId=await draw(f,todo);
  const original=f.read();
  const phase={name:'Delete',messages:[['App','API','DELETE /tasks/42'],['API','App','Deleted',true]],
    notes:['Remove row','Delete record']};
  await assert.rejects(f.change('board_diagram',{frameId,patch:{appendPhase:phase}}));
  const other=await fixture(t);
  const expandedId=await draw(other,{...todo,phases:[...todo.phases,phase]});
  const expanded=stage(other);
  const drifted=stage(f);
  drifted.children(frameId)[0].x+=1;
  assert.throws(()=>appendPhase(drifted,frameId,original,expanded,expandedId),/Manual sequence/);
  const unaffected=stage(f);
  appendPhase(unaffected,frameId,original,expanded,expandedId);
  await unaffected.save();
  const after=stage(f);
  const prior=Object.values(original.snapshot.store).filter(s=>s.parentId===frameId);
  const added=after.children(frameId).filter(s=>!original.snapshot.store[s.id]);
  assert.equal(added.length,5);
  assert.equal(after.revision,original.revision+1);
  assert.deepEqual(added.map(label),['Delete','DELETE /tasks/42','Deleted','Remove row','Delete record']);
  assert.equal(after.shapes.filter(s=>s.type==='frame').length,1);
  for(const s of prior) {
    const n=after.records[s.id];
    if (s.type==='arrow' && s.props.dash==='dotted') assert(n.props.end.y>s.props.end.y);
    else assert.deepEqual(n,s);
  }
  expanded.frame(expandedId).props.w+=1;
  const originalDoc=stage({read:()=>structuredClone(original)});
  assert.throws(()=>appendPhase(originalDoc,frameId,original,expanded,expandedId),/Layout changed/);
  console.log('sequence',JSON.stringify({keptIds:prior.length,added:added.length,heightDelta:after.frame(frameId).props.h-original.snapshot.store[frameId].props.h}));
});
