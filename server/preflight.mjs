import { intersects, obstacles } from './placement.mjs';
import { path } from '../shared/connectors.mjs';
import { label } from '../shared/selection.mjs';
import { overlaps, labelBox, boundLabelCenter } from './flow.mjs';
import { measurer } from './measure-text.mjs';

// Inspect a staged batch in parent coordinates. No editor mutations or save.
// A warning names the zero-based generated shapes so corrections can be local.
export async function preflight(doc, panels, thread, ids, frameId, fit = false) {
  const frame = doc.records[frameId]?.props;
  const warnings = new Map();
  function warn(code, ...indices) {
    if (!warnings.has(code)) warnings.set(code, indices);
  }
  function checkFrame({ x, y, w, h }, i) {
    if (fit && frame) {
      frame.w = Math.max(frame.w, Math.ceil(x + w + 40));
      frame.h = Math.max(frame.h, Math.ceil(y + h + 40));
      if (Math.max(frame.w, frame.h) > 100000) throw new Error('Frame exceeds 100000 px. Split the content.');
    }
    if (frame && (x < 0 || y < 0 || x + w > frame.w || y + h > frame.h)) warn('outside-frame', i);
  }
  const shapes = ids.map(id => doc.records[id]);
  const requests = shapes.map(s => {
    const text = s.meta.whiteboardCode ? ' ' : label(s) || ' ';
    if (s.type === 'text') return { text, size: { s: 18, m: 24, l: 36, xl: 44 }[s.props.size] };
    if (s.type === 'arrow') return { text, size: 20 };
    if (s.props.geo === 'diamond') return { text, size: 18 };
    return { text, size: 18, width: Math.max(1, (s.props.w ?? 200) - 32) };
  });
  const sizes = shapes.every(s => s.meta.whiteboardCode) ? [] : await measurer(panels, thread, doc)(requests);
  const cards = [], labels = [], suggestedNoteHeights = {};
  for (const [i, s] of shapes.entries()) {
    if (s.type === 'arrow') continue;
    const p = s.props, size = sizes[i];
    const w = s.type === 'text' ? size.w : p.w ?? 200;
    const h = s.type === 'text' ? size.h : s.type === 'note' ? 200 + p.growY : p.h;
    if (s.type === 'note' && size.h + 32 > h) {
      warn('possible-text-clip', i);
      suggestedNoteHeights[i] = size.h + 48;
    }
    const card = { i, geo: p.geo, x: s.x, y: s.y, w, h, id: s.id };
    if (s.type === 'geo' && !s.meta.whiteboardCode && label(s) && (p.geo === 'diamond'
      ? size.w / w + size.h / h >= 1 : size.h + 32 > h || w <= 32)) warn('possible-text-clip', i);
    for (const other of cards) if (overlaps(card, other)) warn('overlap', other.i, i);
    cards.push(card);
    checkFrame(card, i);
  }
  if (fit) {
    const existing = await obstacles(doc, frameId, doc.children(frameId), panels, thread, cards);
    for (const card of cards) {
      for (const [id, rect] of existing) if (intersects(card, rect)) warn('child-overlap', card.i, id);
    }
  }
  const bound = new Map();
  for (const record of Object.values(doc.records)) {
    if (record.typeName !== 'binding') continue;
    if (!bound.has(record.fromId)) bound.set(record.fromId, new Set());
    bound.get(record.fromId).add(record.toId);
  }
  const byId = new Map(cards.map(c => [c.id, c]));
  const routes = new Map();
  const near = point => cards.filter(c => Math.hypot(Math.max(0, c.x - point.x, point.x - c.x - c.w),
    Math.max(0, c.y - point.y, point.y - c.y - c.h)) <= 24);
  for (const [i, s] of shapes.entries()) {
    if (s.type !== 'arrow') continue;
    const start = { x: s.x, y: s.y }, end = { x: s.x + s.props.end.x, y: s.y + s.props.end.y };
    const curve = path(start, end, s.props.bend);
    let targets = bound.get(s.id);
    if (!targets) {
      const a = near(start), b = near(end);
      if (a.length !== 1 || b.length !== 1 || a[0] === b[0]) warn('unresolved-connector', i);
      targets = new Set([...a, ...b].map(c => c.id));
    }
    const forward = start.x < end.x || (start.x === end.x && start.y < end.y);
    const route = JSON.stringify(forward ? [start, end, curve.bend] : [end, start, -curve.bend]);
    if (routes.has(route)) warn('stacked-connectors', routes.get(route), i);
    else routes.set(route, i);
    const point = bound.has(s.id) && label(s)
      ? boundLabelCenter(curve, ...[...targets].map(id => byId.get(id))) : curve.middle;
    const box = label(s) ? labelBox(point, sizes[i], 4) : null;
    for (const card of cards) {
      if (!targets.has(card.id) && curve.hits(card, 2)) warn('connector-crossing', i, card.i);
      if (box && overlaps(box, card)) warn('label-overlap', i, card.i);
    }
    checkFrame({ x: curve.left, y: curve.top, w: curve.right - curve.left, h: curve.bottom - curve.top }, i);
    if (box) {
      checkFrame(box, i);
      for (const other of labels) if (overlaps(box, other)) warn('label-overlap', i, other.i);
      labels.push({ i, ...box });
    }
  }
  return { boardId: doc.boardId, revision: doc.revision, dryRun: true, warnings: [...warnings.keys()],
    suggestedNoteHeights, examples: Object.fromEntries(warnings) };
}
