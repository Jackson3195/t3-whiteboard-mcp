import { codeSize } from '../shared/code.mjs';
import { obstacles, intersects, relativePosition, frameOrigin, anchorFor, beside, relativeSpec, planFrame, requirePlacement, frameRect } from './placement.mjs';
import { codeFields, setCode } from './code.mjs';
import { preflight } from './preflight.mjs';
import { documentFor, schema } from './document.mjs';
import { DefaultColorStyle, toRichText } from '@tldraw/tlschema';
import { getIndexAbove, getIndicesBetween, getIndicesAbove } from '@tldraw/utils';
import { z } from 'zod';

const coord = z.number().min(-1e7).max(1e7);
const length = z.number().positive().max(1e5);
const color = z.enum(DefaultColorStyle.values);
const label = z.string().trim().min(1).max(2000);
const origin = { x: coord, y: coord };
const position = { x: coord.optional(), y: coord.optional(), relative: relativePosition.optional() };
const key = label.max(80);
const participant = label.max(30);
const message = z.strictObject({
  from: participant, to: participant, text: label.max(60), reply: z.boolean().optional(),
});

export const drawingItems = z.array(z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('code'), ...position, ...codeFields }),
  z.strictObject({ type: z.literal('text'), ...origin, text: label, color: color.optional(),
    size: z.enum(['s', 'm', 'l', 'xl']).optional() }),
  z.strictObject({ type: z.literal('connector'), from: key, to: key,
    text: label.optional(), color: color.optional(), bend: coord.optional() }),
  z.strictObject({ type: z.literal('box'), ...position, key: key.optional(), geo: z.enum(['rectangle', 'diamond']).optional(), w: length, h: length,
    text: label.optional(), color: color.optional() }),
  z.strictObject({ type: z.literal('arrow'), ...origin, x2: coord, y2: coord,
    text: label.optional(), color: color.optional(), dashed: z.boolean().optional() }),
  z.strictObject({ type: z.literal('notes'), ...position,
    rows: z.array(z.array(label.max(180)).min(1).max(50)).min(1).max(100),
    colors: z.array(color).min(1).max(50).optional().describe('Sticky colors by column, repeating'),
    height: length.min(200).optional().describe('Height of each note, default 200. Use suggestedNoteHeights from dryRun.'),
    rowHeight: length.min(200).optional().describe('Vertical spacing in pixels, default note height plus 24') }),
  z.strictObject({ type: z.literal('sequence'), ...origin,
    participants: z.array(participant).min(2).max(12),
    phases: z.array(z.strictObject({
      name: label.max(24), messages: z.array(message).min(1).max(100),
    })).min(1).max(50) }),
])).min(1).max(500).refine(items => items.some(i => i.relative)
  ? items.every(i => i.relative && i.x === undefined && i.y === undefined)
  : items.every(i => i.type === 'connector' || (i.x !== undefined && i.y !== undefined)),
  'Use either absolute items or only relative boxes, code and notes without coordinates.');

function sequence({ x, y, participants, phases }, box, arrow) {
  if (new Set(participants).size !== participants.length) throw new Error('Duplicate participant.');
  const centers = new Map(participants.map((name, i) => [name, x + 336 + 360 * i]));
  const heights = phases.map(({ messages }) => Math.max(224, messages.length * 56 + 32));
  const height = heights.reduce((sum, h) => sum + h, 0);
  for (const [name, cx] of centers) {
    box(cx - 134, y, 268, 64, name);
    arrow(cx, y + 64, cx, y + 64 + height, '', 'grey', 'dotted', 'none');
  }
  let top = y + 64;
  for (const [i, phase] of phases.entries()) {
    box(x, top + heights[i] / 2 - 34, 176, 68, phase.name, 'violet');
    let cy = top + heights[i] / 2 - (phase.messages.length - 1) * 28;
    for (const { from, to, text, reply } of phase.messages) {
      if (!centers.has(from) || !centers.has(to) || from === to) {
        throw new Error('Each message must name two different listed participants.');
      }
      arrow(centers.get(from), cy, centers.get(to), cy, text, reply ? 'green' : 'blue',
        reply ? 'dashed' : 'solid');
      cy += 56;
    }
    top += heights[i];
  }
}

// Build document records only. The editor and its browser dependencies stay out of the server.
export function appendItems(doc, parentId, items, existing) {
  const boxes = new Map(existing);
  const connectors = [];
  let index = doc.children(parentId).at(-1)?.index ?? 'a0';
  const shapeIds = [];
  function add(type, x, y, text, color, props) {
    if (shapeIds.length >= 500) throw new Error('A batch can create at most 500 shapes.');
    const shape = schema.types.shape.create({
      type, x, y, parentId, index: index = getIndexAbove(index),
      props: { font: 'sans', size: 's', color, richText: toRichText(text ?? ''), ...props },
    });
    doc.records[shape.id] = schema.types.shape.validate(shape);
    shapeIds.push(shape.id);
    return shape;
  }
  function box(x, y, w, h, text, color = 'blue', geo = 'rectangle') {
    return add('geo', x, y, text, color, {
      geo, w, h, dash: 'solid', fill: 'semi', labelColor: 'black', growY: 0,
      url: '', scale: 1, flipX: false, flipY: false, align: 'middle', verticalAlign: 'middle',
    });
  }
  function arrow(x, y, x2, y2, text, color = 'blue', dash = 'solid', head = 'arrow', bend = 0) {
    if (x === x2 && y === y2) throw new Error('Arrow endpoints must differ.');
    return add('arrow', x, y, text, color, {
      kind: 'arc', elbowMidPoint: 0.5, dash, size: 'm', fill: 'none', labelColor: 'black',
      bend, start: { x: 0, y: 0 }, end: { x: x2 - x, y: y2 - y },
      arrowheadStart: 'none', arrowheadEnd: head, labelPosition: 0.5, scale: 1,
    });
  }
  for (const item of items) {
    const { x, y, text, color } = item;
    switch (item.type) {
      case 'code': {
        const { type, x, y, code, ...options } = item;
        setCode(doc, box(x, y, 340, 100, '', 'black'), code, options);
        break;
      }
      case 'text':
        add('text', x, y, text, color ?? 'black', {
          size: item.size ?? 'm', scale: 1, autoSize: true, w: 8, textAlign: 'start',
        });
        break;
      case 'connector':
        connectors.push({ ...item, slot: shapeIds.length + connectors.length });
        break;
      case 'box': {
        const card = box(x, y, item.w, item.h, text, color, item.geo);
        if (item.nodeKey) card.meta.whiteboardNode = item.nodeKey;
        if (item.key) {
          if (boxes.has(item.key)) throw new Error('Duplicate box key: ' + item.key);
          boxes.set(item.key, card);
        }
        break;
      }
      case 'arrow': arrow(x, y, item.x2, item.y2, text, color, item.dash ?? (item.dashed ? 'dashed' : 'solid'), item.head); break;
      case 'sequence': sequence(item, box, arrow); break;
      case 'notes': {
        const colors = item.colors ?? ['yellow'];
        const height = item.height ?? 200;
        item.rows.forEach((row, i) => row.forEach((note, j) => {
          add('note', x + j * 224, y + i * (item.rowHeight ?? height + 24), note, colors[j % colors.length], {
            align: 'start', verticalAlign: 'middle', labelColor: 'black', growY: height - 200,
            fontSizeAdjustment: 1, url: '', scale: 1, textLastEditedBy: null,
          });
        }));
        break;
      }
    }
  }
  // tldraw stacks bound arrows immediately above their higher endpoint.
  // Match that order before sync so the panel won't author a local change.
  const above = new Map();
  const cards = shapeIds.slice();
  for (const { from, to, text, color, bend } of connectors) {
    const a = boxes.get(from), b = boxes.get(to);
    if (!a || !b || a === b) throw new Error('A connector requires two different box keys in this batch.');
    const edge = arrow(a.x + a.props.w / 2, a.y + a.props.h / 2,
      b.x + b.props.w / 2, b.y + b.props.h / 2, text, color, 'solid', 'arrow', bend);
    for (const [terminal, target] of [['start', a], ['end', b]]) {
      const binding = schema.types.binding.create({ type: 'arrow', fromId: edge.id, toId: target.id,
        props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } });
      doc.records[binding.id] = schema.types.binding.validate(binding);
    }
    const higher = a.index > b.index ? a.id : b.id;
    if (!above.has(higher)) above.set(higher, []);
    above.get(higher).push(edge.id);
  }
  if (existing) {
    // Patches must leave all prior sibling indices intact. Allocate a run
    // immediately above each target, before any existing arrow or card.
    const siblings = [...doc.children(parentId).filter(s => doc.records[s.id]), ...cards.map(id => doc.records[id])];
    for (const [id, edges] of above) {
      const i = siblings.findIndex(s => s.id === id);
      const start = siblings[i].index, end = siblings[i+1]?.index;
      const indices = end ? getIndicesBetween(start,end,edges.length) : getIndicesAbove(start,edges.length);
      edges.forEach((edge,j) => { doc.records[edge].index = indices[j]; });
    }
    return shapeIds;
  }
  if (connectors.length) {
    const slots = shapeIds.map(id => doc.records[id].index);
    const order = cards.flatMap(id => [id, ...(above.get(id) ?? [])]);
    order.forEach((id, i) => { doc.records[id].index = slots[i]; });
    // Preserve the caller's expansion order in the receipt, including
    // forward references to boxes defined after the connector.
    connectors.forEach(({ slot }, i) => cards.splice(slot, 0, shapeIds[order.length - connectors.length + i]));
    return cards;
  }
  return shapeIds;
}

export const frameSpec = z.strictObject({ name: label.max(120), relative: relativeSpec, x: coord.optional(), y: coord.optional(), w: length, h: length });

export function appendFrame(doc, pageId, { name, x, y, w, h }) {
  const frame = schema.types.shape.create({ type: 'frame', parentId: pageId,
    index: getIndexAbove(doc.children(pageId).at(-1)?.index ?? 'a0'), x, y,
    props: { name, color: 'black', w, h } });
  doc.records[frame.id] = schema.types.shape.validate(frame);
  return frame.id;
}

// Reserve each item in input order. A notes grid is one anchor, even
// when it expands into many shapes. Local references never use shape IDs.
function nextSlot(item, side, a, boxes) {
  const target = { x: a.x, y: a.y, w: item.w, h: item.h };
  if (item.type === 'code') Object.assign(target, codeSize(item.code, item));
  if (item.type === 'notes') {
    target.w = (Math.max(...item.rows.map(row => row.length)) - 1) * 224 + 200;
    target.h = (item.rows.length - 1) * (item.rowHeight ?? (item.height ?? 200) + 24) + (item.height ?? 200);
  }
  const [axis, size] = ['above','below'].includes(side) ? ['y','h'] : ['x','w'];
  const forward = side === 'rightOf' || side === 'below';
  const past = b => forward ? b[axis] + b[size] + 40 : b[axis] - target[size] - 40;
  target[axis] = past(a);
  const sorted = [...boxes.values()].sort((b,c) => forward ? b[axis]-c[axis] : c[axis]+c[size]-b[axis]-b[size]);
  for (const b of sorted) {
    if (intersects(target, {x:b.x-40,y:b.y-40,w:b.w+80,h:b.h+80})) target[axis] = past(b);
  }
  const {x,y} = target;
  if (Math.min(x,y) < 0 || Math.max(x+target.w,y+target.h) > 100000) throw new Error('No space in this direction. Try another side.');
  return target;
}

async function relativeDraw(doc, args, panels, thread) {
  const first = args.items[0].relative.anchor;
  if (first.startsWith('@')) throw new Error('The first anchor must be a saved shape ID.');
  const parentId = doc.shape(first).parentId;
  if (doc.records[parentId]?.type !== 'frame') {
    throw new Error('Use a child of a page frame as the item anchor. To position a new frame, use frame.relative.');
  }
  const frame = doc.frame(parentId, true);
  if (frame.rotation || !frame.parentId.startsWith('page:') || args.frame || args.fit === false ||
      (args.frameId && frame.id !== args.frameId)) throw new Error('Choose one unrotated page frame containing the anchor and leave fit enabled.');
  const { pageId } = doc.target(args.pageId, frame.id);
  const boxes = await obstacles(doc, frame.id, doc.children(frame.id), panels, thread);
  const items = args.items.map(({relative:{anchor,side}, ...item}, i) => {
    const a = boxes.get(anchor);
    if (!a) throw new Error('Item '+(i+1)+' needs a saved sibling ID or an earlier item such as @1.');
    const target = nextSlot(item, side, a, boxes);
    boxes.set('@'+(i+1),target);
    return {...item, x:target.x, y:target.y};
  });
  return drawBatch(doc, pageId, {...args, frameId:frame.id, fit:true, items}, thread, panels);
}

export function draw(store, thread, args, panels) {
  const { frame } = args;
  if (frame && args.frameId) throw new Error('Use either frame or frameId.');
  const doc = documentFor(store, thread, args);
  if (args.items[0].relative) return relativeDraw(doc, args, panels, thread);
  const anchor = frame && anchorFor(doc, args.pageId, frame);
  const { pageId } = doc.target(anchor?.parentId ?? args.pageId, args.frameId);
  if (args.reflow && !args.frameId) throw new Error('Reflow needs an existing frameId.');
  if (args.fit && !frame && !args.frameId) throw new Error('Fit needs a frame or frameId.');
  if (frame && !anchor && (frame.x === undefined || frame.y === undefined)) {
    return frameOrigin(doc, pageId, frame, panels, thread).then(origin =>
      drawBatch(doc, pageId, { ...args, frame: { ...frame, ...origin } }, thread, panels, null, true));
  }
  return drawBatch(doc, pageId, args, thread, panels, anchor);
}

function drawBatch(doc, pageId, args, thread, panels, anchor, auto = false) {
  const { items, frame } = args;
  const frameId = frame ? appendFrame(doc, pageId, anchor ? { ...frame, x: 0, y: 0 } : frame) : args.frameId;
  const container = doc.records[frameId];
  const old = args.frameId && frameRect(container);
  const shapeIds = appendItems(doc, frameId ?? pageId, items);
  if (frame && shapeIds.length >= 500) throw new Error('Over 500 shapes including the frame.');
  if (!container && !args.dryRun) return saveDraw(doc, pageId, frameId, shapeIds, args);
  return finish();

  async function finish() {
    const fit = args.fit ?? (args.reflow || (!!container &&
      (old || items.every(i => ['box', 'notes', 'code'].includes(i.type))) &&
      shapeIds.some(id => {
        const { type, x, y, props, meta } = doc.records[id];
        return (type === 'note' || (type === 'geo' && !meta.whiteboardCode)) &&
          (x < 0 || y < 0 || x + (props.w ?? 200) > container.props.w ||
            y + (props.h ?? 200) + props.growY > container.props.h);
      })));
    if ((fit || args.dryRun) && items.some(i => i.type === 'sequence')) {
      throw new Error('Use board_diagram for fitted sequences. Manual preflight cannot infer lifelines.');
    }
    const check = (fit || args.dryRun) ? await preflight(doc, panels, thread, shapeIds, frameId, fit) : null;
    if (anchor) Object.assign(container, beside(anchor, frame.relative.side, container.props));
    const plan = container && !auto ? await planFrame(doc, container, old, args.reflow, panels, thread, !!frame && !anchor)
      : { issues: [], moves: [], frameBounds: container && frameRect(container) };
    if (args.dryRun) {
      doc.unchanged();
      const warnings = new Set([...check.warnings, ...plan.issues.map(issue => issue.split(':')[0])]);
      return { ...check, ...plan, warnings: [...warnings] };
    }
    if (fit) plan.issues.push(...check.warnings);
    requirePlacement(plan);
    const result = saveDraw(doc, pageId, frameId, shapeIds, args);
    return fit || args.reflow || anchor ? { ...result, ...plan } : result;
  }
}

function saveDraw(doc, pageId, frameId, shapeIds, { frame, summary }) {
  if (!summary) return { ...doc.commit(), pageId, frameId, shapeIds };
  // Use authored geometry only. Auto-sized text and labels need live
  // measurement, so these bounds must not be used as a clipping boundary.
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const id of shapeIds) {
    const { type, x, y, props } = doc.records[id];
    const w = type === 'note' ? 200 : props.end?.x ?? props.w ?? 0;
    const h = type === 'note' ? 200 + props.growY : props.end?.y ?? props.h ?? 0;
    left = Math.min(left, x, x + w);
    top = Math.min(top, y, y + h);
    right = Math.max(right, x, x + w);
    bottom = Math.max(bottom, y, y + h);
  }
  return { ...doc.commit(), pageId, frameId, created: shapeIds.length + Number(!!frame), measurement: 'authored',
    bounds: { x: left, y: top, w: right - left, h: bottom - top } };
}
