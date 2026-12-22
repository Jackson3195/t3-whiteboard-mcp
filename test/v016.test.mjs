import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {mapHighlights} from '../shared/highlights.mjs';

const frame={name:'Delivery',x:0,y:0,w:540,h:220};
const box=(x=40,y=40)=>({type:'box',x,y,w:200,h:90,text:'Check'});
const relative=(anchor,side='rightOf')=>({anchor,side});
test('relative items reference earlier footprints, skip obstacles and pass a single atomic preflight',async t=>{
  const {change,read,edit}=await fixture(t);
  const {shapeIds:[anchor],frameId}=await change('board_draw',{frame,items:[box(),{...box(280),w:220}]});
  const items=[
    {type:'code',code:'const a = 3',relative:relative(anchor)},
    {type:'notes',rows:[['Test','Deploy']],relative:relative('@1','below')},
    {type:'box',w:200,h:90,text:'Done',relative:relative('@2')}];
  const draw=(items,extra={})=>change('board_draw',{items,...extra});
  const saved=read();
  for (const last of [box(),{...items[2],relative:relative('@3')},{...items[2],text:'W'.repeat(180)},
    {...items[2],relative:relative(frameId)}]) await assert.rejects(draw([...items.slice(0,2),last]));
  await assert.rejects(draw(items,{expectedRevision:1}),/conflict/i);
  const dry=await draw(items,{dryRun:true});
  assert.deepEqual(dry.warnings,[]);
  assert.deepEqual(read(),saved);
  const r=await draw(items);
  assert.equal(r.revision,saved.revision+1);
  assert.deepEqual(r.frameBounds,dry.frameBounds);
  const s=read().snapshot.store;
  assert.deepEqual(r.shapeIds.map(id=>[s[id].x,s[id].y]),[[540,40],[540,173],[764,173],[1004,173]]);
  edit(store=>store[frameId].isLocked=true);
  await assert.rejects(draw(items),/Locked/);
});

test('independent offset columns retain X and repair without drifting across lanes',async t=>{
  const {change,read,edit}=await fixture(t);
  const frameIds=[];
  for(const [x,y,w] of [[0,-3000,1000],[0,0,380],[24,200,380],[500,0,480],[500,200,180]]) {
    frameIds.push((await change('frame_create',{...frame,x,y,w,h:160})).frameId);
  }
  const repair=()=>change('board_repair',{frameIds,mode:'apply'});
  assert.deepEqual((await repair()).moves.map(m=>[m.x,m.y]),[[24,320],[500,320]]);
  assert((await repair()).unchanged);
  edit(s=>{s[frameIds[2]].x=25;s[frameIds[2]].y=200;});
  const snapshot=read();
  await assert.rejects(repair(),/Ambiguous/);
  assert.deepEqual(read(),snapshot);
  edit(s=>s[frameIds[2]].x=20);
  frameIds.push((await change('frame_create',{...frame,x:40,y:400,w:380,h:160})).frameId);
  await assert.rejects(repair(),/Ambiguous/);
});

test('code line identity survives insert/delete, duplicates, CRLF, blank lines and reorders',()=>{
  const check=(a,b,marks,expected)=>assert.deepEqual(mapHighlights(a,b,marks),{lines:expected,lost:false});
  check('a\nb\nc','b\na\nc',[2],[1]);
  check('a\nb\nc','q\na\nb',[2],[3]);
  check('a\r\n\r\n値','📝\na\n\n値',[2,3],[3,4]);
  check('a\nb\nc','a\nc',[3],[2]);
  check('x\nx','x\nx\nx',[2],[2]);
  assert(mapHighlights('a\nx\nx\nb','a\nx\nb',[2]).lost);
  assert(mapHighlights('a\nb','a',[2]).lost);
});
test('literal edits reanchor marks, reject ambiguity, and respect explicit overrides',async t=>{
  const {change,read}=await fixture(t);
  const {shapeIds:[shapeId]}=await change('board_draw',{items:[{type:'code',code:'first\na\na\nend',x:0,y:0,highlightLines:[3,3]}]});
  const edit=patch=>change('board_edit',{changes:[{shapeId,...patch}]});
  const lines=()=>read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines;
  assert.deepEqual(lines(),[3]);
  await edit({replace:{find:'first\na\n',replacement:'first\n'}});
  assert.deepEqual(lines(),[2]);
  await edit({replace:{find:'first',replacement:'// note\nfirst'}});
  assert.deepEqual(lines(),[3]);
  const saved=read();
  await assert.rejects(edit({replace:{find:'a\n',replacement:''}}),/highlightLines/);
  await assert.rejects(edit({highlightLines:[8]}),/line count/);
  assert.deepEqual(read(),saved);
  await edit({code:'new',highlightLines:[]});
  assert.deepEqual(lines(),[]);
});

test('pinned compact changes restore removed shapes and bindings, report hidden fields and reset large results',async t=>{
  const {call,read,change,edit}=await fixture(t);
  const {shapeIds:[a,b,arrow],frameId}=await change('board_draw',{frame:{...frame,w:2400,h:600},fit:false,items:[
    {...box(),key:'a'},{...box(340),key:'b'},{type:'connector',from:'a',to:'b'},
    ...Array.from({length:8},(_,i)=>box(i*260,320))]});
  const sinceRevision=read().revision;
  const query=extra=>call('board_read',{boardId:'default',frameId,sinceRevision,...extra});
  assert.equal((await query({})).mode,'delta');
  await change('board_delete',{shapeIds:[arrow,b]});
  const revision=read().revision;
  edit(s=>{ s[a].props.fill='solid'; });
  const diff=await query({revision});
  assert.deepEqual(diff.shapes.remove.sort(),[arrow,b].sort());
  assert.equal(diff.bindings.remove.length,2);
  assert.deepEqual((await query({})).unrepresented.ids,[a]);
  edit(s=>{s[a].parentId='page:page';s[a].index='a8';});
  assert((await query({})).shapes.remove.includes(a));
  assert.equal((await query({sinceRevision:1})).mode,'full');
  await assert.rejects(query({sinceRevision:200}),/exceeds/);
  await assert.rejects(query({offset:1}),/compact/);
});

// Replay the independent spike fixtures through the shipping highlight mapper.
const S='import a\n\nconst n = 1\n\nreturn n'                         // blank lines 2 and 4
const X='start\nx()\nx()\nx()\nend'
// [name, source, highlights, patch, line text each highlight should end on (hand-built), expected lines or 'refuse']
const cases=[
 ['insertAbove/replace',S,[5],{replace:{find:'const n',replacement:'// c\nconst n'}},[6]],
 ['insertAbove/full',S,[5],{code:'// c\n'+S},[6]],
 ['deleteAbove/replace',S,[5],{replace:{find:'import a\n',replacement:''}},[4]],
 ['deleteAbove/full',S,[5],{code:S.slice(9)},[4]],
 ['appendBelow/full',S,[3],{code:S+'\nmore'},[3]],
 ['insertBeforeHighlighted/replace',S,[3],{replace:{find:'const n',replacement:'// c\nconst n'}},[4]],
 ['insertAfterHighlighted/replace',S,[3],{replace:{find:'n = 1',replacement:'n = 1\nlog(n)'}},[3]],
 ['blankHighlighted,insertBlank/full',S,[4],{code:'import a\n\nconst n = 1\n\n\nreturn n'},'refuse'],
 ['blankHighlighted,insertFar/full',S,[4],{code:'// c\n'+S},[5]],
 ['dupLines,deleteOne/full',X,[3],{code:'start\nx()\nx()\nend'},'refuse'],
 ['dupLines,deleteFirst/replace',X,[3],{replace:{find:'start\nx()\n',replacement:'start\n'}},[2]],
 ['deleteHighlighted/replace',S,[3],{replace:{find:'const n = 1\n',replacement:''}},'refuse'],
 ['splitHighlighted/replace',S,[3],{replace:{find:'n = 1',replacement:'n =\n  1'}},'refuse'],
 ['joinHighlighted/replace',S,[5],{replace:{find:'\n\nreturn',replacement:'; return'}},'refuse'],
 ['sameCountRename/full',S,[3,5],{code:S.replaceAll('n','m')},[3,5]],
 ['sameCountReorder/full','a\nb\nc\nd',[2],{code:'b\na\nc\nd'},'1 or refuse'],
 ['sameCountInsertDelete/full','a\nb\nc\nd',[2],{code:'new\na\nb\nc'},'3 or refuse'],
 ['sameCountInsertDelete/replace','a\nb\nc\nd',[2],{replace:{find:'a\nb\nc\nd',replacement:'new\na\nb\nc'}},'3 or refuse'],
 ['twoHunks/full','a\nb\nc\nd\ne',[3],{code:'z\na\nb\nc\nd\ny\ne'},[4]],
 ['range/full','a\nb\nc\nd\ne',[2,3,4],{code:'z\na\nb\nc\nd\ne'},[3,4,5]],
 ['insertInsideRange/replace','a\nb\nc\nd\ne',[2,3,4],{replace:{find:'c\n',replacement:'c\nnew\n'}},[2,3,5]],
 ['duplicateHighlights/full',S,[5,5,3],{code:'// c\n'+S},[4,6]],
 ['beyondEnd/full',S,[99],{code:'// c\n'+S},'refuse'],
 ['trailingNewline/full',S+'\n',[5],{code:'// c\n'+S+'\n'},[6]],
 ['crlf/full',S.replaceAll('\n','\r\n'),[5],{code:'// c\r\n'+S.replaceAll('\n','\r\n')},[6]],
 ['crlfToLf/full',S.replaceAll('\n','\r\n'),[5],{code:S},[5]],
 ['explicitWins/full',S,[5],{code:'// c\n'+S,highlightLines:[1]},[1]],
]

test('all 27 highlight decisions agree with the independent before/after fixtures',()=>{
  for (const [name,source,marks,patch,want] of cases) {
    const r=patch.replace;
    const next=r ? source.replace(r.find,r.replacement) : patch.code;
    const mapped=mapHighlights(source,next,marks,r);
    const got=patch.highlightLines??(mapped.lost?'refuse':mapped.lines);
    if (typeof want==='string'&&want.endsWith(' or refuse')) {
      assert(got==='refuse'||String(got)===want[0],name);
    } else assert.deepEqual(got,want,name);
  }
});

test('settings-only edits preserve legacy out-of-range marks until explicitly corrected',async t=>{
  const {change,edit,read}=await fixture(t);
  const {shapeIds:[shapeId]}=await change('board_draw',{items:[{type:'code',code:'a\nb',x:0,y:0}]});
  edit(s=>s[shapeId].meta.whiteboardCode.highlightLines=[9]);
  const update=patch=>change('board_edit',{changes:[{shapeId,...patch}]});
  await update({filename:'x.py',lineNumbers:false,language:'python'});
  const saved=read();
  assert.deepEqual(saved.snapshot.store[shapeId].meta.whiteboardCode.highlightLines,[9]);
  await assert.rejects(update({highlightLines:[9]}),/line count/);
  await assert.rejects(update({code:'a\nb\nc'}),/highlightLines/);
  assert.deepEqual(read(),saved);
  await update({code:'a\nb\nc',highlightLines:[3]});
});

test('editing a single marked line can temporarily duplicate a different line',()=>{
  for(const [before,after,line] of [['foo(a)\nfoo(\nz','foo(a)\nfoo(a)\nz',2],['a\n\nbee\nc','a\n\n\nc',3]]){
    assert.deepEqual(mapHighlights(before,after,[line]),{lines:[line],lost:false});
    assert.deepEqual(mapHighlights(after,before,[line]),{lines:[line],lost:false});
  }
});

test('a frame-scoped read includes changed frame metadata separately from children',async t=>{
  const {change,edit,call,read}=await fixture(t);
  const {frameId}=await change('board_draw',{frame,items:[box(),box(300)]});
  const sinceRevision=read().revision;
  edit(s=>{s[frameId].props.name='Renamed';s[frameId].x=180;s[frameId].props.w=650;});
  const delta=await call('board_read',{boardId:'default',frameId,sinceRevision});
  assert.equal(delta.mode,'delta');
  assert.equal(delta.frame.id,frameId);
  assert.equal(delta.frame.name,'Renamed');
  assert.equal(delta.frame.x,180);
  assert.equal(delta.frame.w,650);
  assert.equal(delta.shapes,undefined);
});
