// Disposable proposals only. No MCP tools registered; use fixture clients and
// board_update so the same schema, revision check and draft protection apply.
import { indexDocument, validateReplacement } from '../../../server/document.mjs';
import { patchFlow } from '../../../server/patch.mjs';
import { offlineMeasure } from '../../../server/measure-text.mjs';
import { codeOptions } from '../../../shared/code.mjs';
import { label } from '../../../shared/selection.mjs';
import { isDeepStrictEqual } from 'node:util';
import { fitCards, overlaps } from '../../../server/flow.mjs';
import { appendItems } from '../../../server/draw.mjs';

export const bytes = value => Buffer.byteLength(JSON.stringify(value));

export function project({boardId, revision, snapshot}, frameId) {
  const doc = indexDocument(snapshot);
  const frame = doc.frame(frameId);
  const children = doc.children(frameId);
  const annotations = children.filter(s => codeOptions(s) || ['note','text'].includes(s.type));
  const nodes = children.filter(s => s.type === 'geo' && !codeOptions(s));
  const arrows = children.filter(s => s.type === 'arrow');
  if (nodes.length + arrows.length + annotations.length !== children.length ||
      nodes.some(s => !['rectangle','diamond'].includes(s.props.geo) || s.rotation)) {
    throw Error('Unsupported frame geometry');
  }
  const counts = new Map();
  for (const n of nodes) {
    const k = n.meta.whiteboardNode;
    if (k) counts.set(k, 1 + (counts.get(k) || 0));
  }
  const refs = new Map(nodes.map(n => {
    const k = n.meta.whiteboardNode;
    // Existing tools accept IDs or keys. Never choose one copy at random.
    return [n.id, typeof k === 'string' && counts.get(k) === 1 && !k.startsWith('shape:') ? k : n.id];
  }));
  if (nodes.some(n => refs.has(n.meta.whiteboardNode))) throw Error('Node key shadows a shape ID');
  const terminals = new Map(arrows.map(a => [a.id, {}]));
  const inside = new Set(children.map(c => c.id));
  for (const b of doc.bindings) {
    if (!inside.has(b.fromId) && !inside.has(b.toId)) continue;
    if (!terminals.has(b.fromId) || !refs.has(b.toId)) throw Error('Cross-frame or non-card binding');
    terminals.get(b.fromId)[b.props.terminal] = refs.get(b.toId);
  }
  const edges = arrows.map(a => {
    const {start,end} = terminals.get(a.id);
    if (!start || !end || start === end) throw Error('Incomplete or ambiguous edge');
    return [start,end,label(a),a.id];
  });
  const locked = children.filter(s => doc.locations.get(s.id).locked).map(s => refs.get(s.id) ?? s.id);
  return {boardId,revision,frameId,name:frame.props.name,direction:frame.meta.whiteboardDirection,
    nodes:Object.fromEntries(nodes.map(n => [refs.get(n.id),n.props.geo === 'diamond' ?
      {text:label(n),shape:'diamond'} : label(n)])), edges,
    ...(locked.length ? {locked} : {}),
    ...(annotations.length ? {annotations:annotations.map(s => [s.id,codeOptions(s)?'code':s.type])} : {})};
}

export function hits({boardId,revision,snapshot}, query) {
  const {shapes} = indexDocument(snapshot);
  const needle = query.toLowerCase(), results = [];
  for (const s of shapes) {
    const code = codeOptions(s);
    const field = [s.props.name,code?.filename,s.meta.whiteboardNode,label(s)]
      .find(v => typeof v === 'string' && v.toLowerCase().includes(needle));
    if (field === undefined) continue;
    const start = Math.max(0,field.toLowerCase().indexOf(needle)-20);
    results.push([s.id,s.parentId,code?'code':s.type,field.slice(start,start+72)]);
  }
  return {boardId,revision,results};
}

export function stage(f) {
  const {boardId,revision:expectedRevision,snapshot} = f.read();
  const doc = indexDocument(snapshot);
  return {...doc, boardId, revision:expectedRevision, snapshot,
    async save() {
      validateReplacement(snapshot);
      return f.call('board_update',{boardId,expectedRevision,snapshot});
    }};
}

export function rect(s) {
  if (s.rotation) throw Error('Need transformed bounds');
  const {x,y,props:p} = s;
  if (s.type === 'note') return {x,y,w:200*p.scale,h:(200+p.growY)*p.scale};
  if (s.type === 'geo') return {x,y,w:p.w,h:p.h+p.growY};
  throw Error('Need live measurements');
}

export async function mixed(doc,frameId,patch) {
  // Treat only saved-size, unbound annotations as solid obstacles. Keep all
  // original records and sibling indices available to the real patcher.
  const children = doc.children(frameId);
  const fixed = children.filter(s => codeOptions(s) || s.type === 'note');
  const ids = new Set(fixed.map(s => s.id));
  if (doc.bindings.some(b => ids.has(b.toId))) throw Error('Bound annotation');
  const refs = [...(patch.removeNodes??[]),...Object.keys(patch.relabel??{}),
    ...(patch.addEdges??[]).flatMap(e => e.slice(0,2))];
  if (refs.some(k => ids.has(k))) throw Error('Annotation is not a flow node');
  const obstacles = children.map(s => ids.has(s.id) ? {
    id:s.id,type:'geo',x:s.x,y:s.y,index:s.index,meta:{},
    props:{...rect(s),geo:'rectangle',growY:0}
  } : s);
  const staged = {...doc, children:id => id===frameId ? obstacles : doc.children(id),
    unchanged:()=>({unchanged:true}),commit:()=>({})};
  return patchFlow(staged,{frameId,patch},offlineMeasure);
}

// Make a native mono rectangle. In the spike, conversion is limited to an
// isolated, unbound, plain text shape. Keep its identity, index and metadata.
export function asCode(doc,id,language) {
  const s = doc.shape(id,true);
  if (s.type !== 'text' || s.rotation || doc.bindings.some(b => b.toId === id) ||
      doc.children(s.parentId).length !== 1 || JSON.stringify(s.props.richText).includes('"marks"')) {
    throw Error('Unsafe conversion');
  }
  const [generated] = appendItems(doc,s.parentId,[{type:'code',x:s.x,y:s.y,code:label(s),language}]);
  const block = doc.records[generated];
  doc.records[id] = {...s,type:block.type,props:block.props,meta:{...s.meta,...block.meta}};
  delete doc.records[generated];
}

export function rightOf(doc,anchorId,item,gap=40) {
  const anchor = doc.shape(anchorId);
  const parent = doc.frame(anchor.parentId,true);
  const boxes = doc.children(parent.id).map(rect);
  const region = rect(anchor);
  const target = {x:region.x+region.w+gap,y:region.y,w:item.w,h:item.h};
  // Monotone sweep for a single horizontal lane of saved-size rectangles.
  for (const b of boxes.sort((a,b)=>a.x-b.x)) {
    if (overlaps(target,{x:b.x-gap,y:b.y-gap,w:b.w+2*gap,h:b.h+2*gap})) target.x=b.x+b.w+gap;
  }
  const [id] = appendItems(doc,parent.id,[{...item,...target}]);
  parent.props.w = Math.max(parent.props.w,target.x+target.w+gap);
  parent.props.h = Math.max(parent.props.h,target.y+target.h+gap);
  return id;
}

// Test a narrowly scoped policy for single-lane, top-to-bottom generated flows.
// The caller supplies exactly which neighbours can move, with saved positions
// from creation. Any intervening manual movement invalidates that permission.
export async function expandLane(doc,frameId,key,text,movable) {
  const frame=doc.frame(frameId,true);
  const graph=project(doc,frameId);
  const lane=doc.children(frameId).filter(s=>s.type==='geo').sort((a,b)=>a.y-b.y);
  const ahead=lane.find(s=>s.meta.whiteboardNode===key);
  if (ahead!==lane[0] || graph.direction!=='down' || graph.annotations ||
      graph.edges.length!==lane.length-1 || lane.some(s=>s.props.geo!=='rectangle' || s.x!==ahead.x) ||
      !lane.slice(1).every((s,i)=>graph.edges.some(([a,b,t])=>
        a===lane[i].meta.whiteboardNode && b===s.meta.whiteboardNode && t===''))) {
    throw Error('Expected simple downwards chain');
  }
  for(const child of doc.children(frameId)) doc.shape(child.id,true);
  const request={frameId,patch:{relabel:{[key]:text}}};
  const fit={text,geo:'rectangle'};
  await fitCards([fit],[],offlineMeasure);
  let bottom=Math.max(16,ahead.y+(ahead.props.h-fit.h)/2)+Math.max(fit.h,ahead.props.h);
  const moved=[];
  for (const s of lane.slice(1)) {
    const minY=bottom+80;
    if (s.y<minY) {
      const saved=movable.get(s.id);
      if (!saved || saved.x!==s.x || saved.y!==s.y) throw Error('Manual neighbour');
      moved.push({id:s.id,dy:minY-s.y});
      s.y=minY;
    }
    bottom=s.y+rect(s).h;
  }
  const plan=await patchFlow({...doc,commit:()=>({})},request,offlineMeasure);
  return {moved,bounds:plan.bounds};
}

// Deliberately narrow sequence experiment. Compare with a known pristine
// snapshot before extending vertical lifelines and appending a phase. No guess
// from visual similarity when an old shape changed or the lane widths differ.
export function appendPhase(doc,frameId,pristine,expanded,expandedId) {
  const frame=doc.frame(frameId,true);
  const base=indexDocument(pristine.snapshot);
  const before=base.children(frameId), current=doc.children(frameId);
  const next=expanded.children(expandedId);
  if (!isDeepStrictEqual(base.frame(frameId),frame) || !isDeepStrictEqual(before,current)) {
    throw Error('Manual sequence change');
  }
  if (next.length<=before.length || expanded.frame(expandedId).props.w!==frame.props.w) {
    throw Error('Layout changed');
  }
  for (const [i,s] of current.entries()) {
    const replacement={...next[i],id:s.id,parentId:frameId,index:s.index};
    const compare=structuredClone(s);
    if (s.type==='arrow' && s.props.dash==='dotted' &&
        replacement.props.end.x===0 && replacement.props.end.y>=s.props.end.y) {
      compare.props.end.y=replacement.props.end.y;
    }
    if (!isDeepStrictEqual(compare,replacement)) throw Error('Layout changed');
    doc.records[s.id]=compare;
  }
  for (const s of next.slice(before.length)) {
    if(doc.records[s.id]) throw Error('ID collision');
    doc.records[s.id]={...s,parentId:frameId};
  }
  frame.props.h=expanded.frame(expandedId).props.h;
}
