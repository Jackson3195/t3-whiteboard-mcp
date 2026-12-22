import { z } from 'zod';
import { toRichText } from '@tldraw/tlschema';
import { label } from '../shared/selection.mjs';
import { savedBox } from './layout.mjs';
import { appendItems } from './draw.mjs';
import { checkBindings } from './frames.mjs';
import { problem } from './errors.mjs';
import { path } from '../shared/connectors.mjs';
import { flow, boundLabelCenter, center, fitCards, labelBox, overlaps, route, wrapDecision } from './flow.mjs';

const ref = z.string().min(1).max(256);
export const patchSpec = z.strictObject({
  addNodes: flow.shape.nodes.optional(),
  addEdges: z.array(z.array(ref).min(2).max(3).pipe(z.tuple([ref, ref, z.string().trim().min(1).max(120).optional()]))).max(498).optional(),
  relabel: z.record(ref, z.string().trim().min(1).max(2000)).optional(),
  removeNodes: z.array(ref).max(499).optional(),
  removeEdges: z.array(ref).max(499).optional(),
});

function blocked() {
  throw problem('ROUTE_BLOCKED', 'Cannot fit the change around existing cards and connectors.',
    'Make space in the frame or shorten the labels and retry.');
}

// Keep the original cards anchored. Try the continuation of the neighbouring
// lane first, then the other axis if that would cut across an existing route.
function place(cards, edges, added, right) {
  const placed = [...cards.values()].filter(c => !c.fresh);
  for (const card of added) {
    const edge = edges.find(([a,b]) => (a === card.key && placed.includes(cards.get(b))) ||
      (b === card.key && placed.includes(cards.get(a))));
    const near = edge && cards.get(edge[0] === card.key ? edge[1] : edge[0]);
    const [x,y,w,h] = right ? ['y','x','h','w'] : ['x','y','w','h'];
    card[x] = near ? Math.max(48, near[x] + (near[w] - card[w])/2) : 48;
    card[y] = Math.max(-112, ...placed.map(c => c[y] + c[h])) + 160;
    placed.push(card);
  }
}

export async function patchFlow(doc, {frameId, pageId, patch, dryRun}, batch, placement) {
  const frame = doc.frame(frameId, true);
  const target = doc.target(pageId, frameId);
  const children = doc.children(frameId);
  checkBindings(doc, children, frameId);
  const annotations = new Set();
  const cards = new Map(), keys = new Map(), existing = new Map(), arrows = new Map();
  for (const s of children) {
    if (s.type === 'arrow' && s.props.kind === 'arc' && !s.rotation) {
      arrows.set(s.id, { shape:s, bindings:[] });
      continue;
    }
    if (s.type === 'note' || s.meta.whiteboardCode) {
      annotations.add(s.id);
      cards.set(s.id, {key:s.id, ...savedBox(s), geo:'rectangle'});
      continue;
    }
    const {geo,w,h,growY} = s.props;
    if (s.type !== 'geo' || s.rotation || !['rectangle','diamond'].includes(geo)) {
      throw new Error('Patch a flow frame containing only unrotated cards, bound arrows, code and notes.');
    }
    cards.set(s.id, {key:s.id, x:s.x, y:s.y, w, h:h+growY, geo, text:label(s)});
    existing.set(s.id,s);
    const key = s.meta.whiteboardNode;
    if (typeof key === 'string') {
      if (!keys.has(key)) keys.set(key,[]);
      keys.get(key).push(s.id);
    }
  }
  for (const b of doc.bindings) {
    if (annotations.has(b.toId)) throw new Error('Detach bindings to annotations before patching a flow.');
    const arrow = arrows.get(b.fromId);
    if (!arrow) continue;
    arrow[b.props.terminal] = b.toId;
    arrow.bindings.push(b.id);
  }
  function resolve(ref, writable = true) {
    if (annotations.has(ref)) throw new Error('A fixed annotation cannot be used as a flow node.');
    const ids = new Set(keys.get(ref));
    if (cards.has(ref)) ids.add(ref);
    if (ids.size > 1) throw problem('AMBIGUOUS_NODE', 'Multiple cards match ' + ref,
      'Use one of the shape IDs.', {candidates:[...ids]});
    const [id] = ids;
    if (!cards.has(id)) throw problem('UNKNOWN_NODE', 'Unknown node in this frame: ' + ref,
      'Read the frame and provide a node key or shape ID from it.');
    if (writable && existing.has(id)) doc.shape(id,true);
    return id;
  }

  const { addNodes={}, addEdges=[], relabel={}, removeNodes=[], removeEdges=[] } = patch;
  if (!Object.keys(patch).length) throw new Error('Provide a flow change.');
  const removed = new Set(removeNodes.map(k => resolve(k)));
  const removedEdges = new Set(removeEdges);
  for (const id of removedEdges) if (!arrows.has(id)) throw new Error('Unknown arrow in this frame: ' + id);
  const kept = [];
  for (const [id, {shape,start,end,bindings}] of arrows) {
    if (!cards.has(start) || !cards.has(end) || start === end) throw new Error('Patch requires two bound card endpoints on ' + id);
    if (removedEdges.has(id) || removed.has(start) || removed.has(end)) {
      for (const ref of [id,start,end]) doc.shape(ref,true);
      removedEdges.add(id);
      for (const key of [id,...bindings]) delete doc.records[key];
    } else kept.push({ shape, edge:[start,end,label(shape)] });
  }
  for (const id of removed) {
    cards.delete(id);
    existing.delete(id);
    delete doc.records[id];
  }
  const added = [], renamed = [];
  for (const [key,node] of Object.entries(addNodes)) {
    const geo = node.shape ?? 'rectangle';
    const text = geo === 'diamond' ? wrapDecision(node.text) : node.text ?? node;
    if (keys.has(key) || cards.has(key)) {
      const card = cards.get(resolve(key));
      if (text !== card.text || geo !== card.geo) throw new Error('Node already exists. Use relabel for ' + key);
      continue;
    }
    if (key.startsWith('shape:')) throw new Error('Use a new node key, not a shape ID.');
    const card = { key, text, geo, fresh:true, changed:true };
    cards.set(key,card);
    added.push(card);
  }
  for (const [ref,value] of Object.entries(relabel)) {
    const id = resolve(ref), card = cards.get(id);
    const text = card.geo === 'diamond' ? wrapDecision(value) : value;
    if (card.changed) throw new Error('Specify each card once.');
    if (card.text === text) continue;
    const { font, size, scale } = existing.get(id).props;
    if (font !== 'sans' || size !== 's' || scale !== 1) throw new Error('Refitting requires an unscaled small sans card.');
    Object.assign(card, {text,changed:true});
    renamed.push(card);
  }
  const affected = k => cards.get(k).changed;
  const fixed = kept.filter(({edge:[a,b]}) => !affected(a) && !affected(b));
  const reroute = kept.filter(({edge:[a,b]}) => affected(a) || affected(b));
  for (const {shape} of reroute) doc.shape(shape.id,true);
  const edges = [...fixed,...reroute].map(e => e.edge);
  for (const [from,to,text=''] of addEdges) {
    const a = resolve(from), b = resolve(to);
    if (a === b) throw new Error('Use two different nodes.');
    if (!edges.some(e => e[0] === a && e[1] === b && e[2] === text)) edges.push([a,b,text]);
  }
  if (cards.size + edges.length > 499) throw new Error('Split flows larger than 499 cards and arrows.');
  const created = added.length + edges.length - kept.length;
  const deleted = removed.size + removedEdges.size;
  const bounds = { x:frame.x, y:frame.y, w:frame.props.w, h:frame.props.h };
  const result = { frameId, pageId:target.pageId, bounds, created, deleted, relabeled:renamed.length };
  if (!created && !deleted && !renamed.length) return {...result,...doc.unchanged(),dryRun};
  if (created || renamed.length) {
    const sizes = await fitCards([...added,...renamed],edges,batch);
    for (const c of renamed) {
      const s = existing.get(c.key);
      const oldH = s.props.h + s.props.growY;
      c.w = Math.max(c.w,s.props.w);
      c.h = Math.max(c.h,oldH);
      c.x = s.x = Math.max(16,s.x+(s.props.w-c.w)/2);
      c.y = s.y = Math.max(16,s.y+(oldH-c.h)/2);
      Object.assign(s.props,{ w:c.w,h:c.h,growY:0,richText:toRichText(c.text) });
    }
    for (const c of renamed) if ([...cards.values()].some(b => b !== c && !b.fresh && overlaps(c,b))) blocked();
    // A larger decision may now cover a previously unrelated return arc.
    // Only release routes whose actual path or label is obstructed.
    const obstructed = new Set();
    for (const [i,{shape,edge:[from,to,text]}] of fixed.entries()) {
      const a = cards.get(from), b = cards.get(to);
      const curve = path(center(a),center(b),shape.props.bend);
      const box = text && labelBox(boundLabelCenter(curve,a,b),sizes[i],18);
      if (renamed.some(c => curve.hits(c,18) || (box && overlaps(box,c)))) {
        doc.shape(shape.id,true);
        obstructed.add(i);
      }
    }
    const reserved = new Map(fixed.map(({shape},i) => [i,shape.props.bend]));
    for (const i of obstructed) reserved.delete(i);
    const right = frame.meta.whiteboardDirection === 'right';
    let plan;
    for (const across of [right,!right]) {
      place(cards,edges,added,across);
      plan = route(cards,edges,sizes,reserved);
      if (plan || !added.length) break;
    }
    if (!plan) blocked();
    for (const i of obstructed) fixed[i].shape.props.bend = plan.items[i].bend;
    reroute.forEach(({shape},i) => { shape.props.bend = plan.items[fixed.length+i].bend; });
    bounds.w = Math.max(bounds.w, Math.ceil(plan.right)+40);
    bounds.h = Math.max(bounds.h, Math.ceil(plan.bottom)+40);
    if (Math.max(bounds.w,bounds.h)>100000) throw new Error('Split flows larger than 100000 px.');
    Object.assign(frame.props,{w:bounds.w,h:bounds.h});
    const items = added.map(c => ({...c,type:'box',nodeKey:c.key,color:c.geo === 'diamond' ? 'violet' : 'blue'}));
    appendItems(doc,frameId,[...items,...plan.items.slice(kept.length)],existing);
  }
  if (placement) Object.assign(result, await placement(frame));
  if (dryRun) {
    doc.unchanged();
    return {...result,boardId:doc.boardId,revision:doc.revision,dryRun:true};
  }
  return {...result,...doc.commit()};
}
