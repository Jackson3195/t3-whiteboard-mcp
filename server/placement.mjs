import { label } from '../shared/selection.mjs';
import { savedBox } from './layout.mjs';
import { z } from 'zod';
import { frameGap } from '../shared/frame-spacing.mjs';
import { problem } from './errors.mjs';

// Use the same page bottom for diagrams, manual batches and empty frames.
export async function frameOrigin(doc, pageId, { x, y }, panels, thread) {
  const originRequired = () => problem('ORIGIN_REQUIRED', 'Specify both x and y for this page.',
    'Open a current panel for automatic placement or choose an unoccupied position using board_read.');
  if ((x === undefined) !== (y === undefined)) throw originRequired();
  if (x !== undefined) return { x, y };
  const obstacles = doc.children(pageId);
  let bottom = -frameGap;
  if (obstacles.some(s => s.rotation || !['geo', 'frame', 'image', 'video', 'note'].includes(s.type))) {
    const live = panels?.active?.(thread).find(p => p.boardId === doc.boardId);
    if (!live) throw originRequired();
    try {
      const result = await panels.command(thread, live.panelId, {
        command: 'pageBottom', boardId: doc.boardId, revision: doc.revision, pageId,
      });
      bottom = z.number().min(-frameGap).parse(result.value);
    } catch (error) {
      if (error.message === 'Unknown panel command.') throw originRequired();
      throw error;
    }
  } else {
    for (const s of obstacles) {
      const height = s.type === 'note' ? (200 + s.props.growY) * s.props.scale : s.props.h + (s.props.growY ?? 0);
      bottom = Math.max(bottom, s.y + height);
    }
  }
  if (bottom + frameGap > 1e7) throw new Error('Specify an origin within the canvas coordinate limits.');
  return { x: 0, y: bottom + frameGap };
}

export const relativePosition = z.strictObject({
  anchor: z.string().min(1).max(256),
  side: z.enum(['above', 'below', 'leftOf', 'rightOf']),
});
export const relativeSpec = relativePosition.optional().describe('Place beside a page frame by ID instead of x and y');

export function anchorFor(doc, pageId, { relative, x, y }) {
  if (!relative) return;
  if (x !== undefined || y !== undefined) throw new Error('Choose relative placement or x and y.');
  const anchor = doc.frame(relative.anchor);
  if (anchor.rotation || !anchor.parentId.startsWith('page:') || (pageId && anchor.parentId !== pageId)) {
    throw new Error('Choose an unrotated anchor frame on the target page.');
  }
  return anchor;
}

// Resolve after sizing. Left and above depend on the final dimensions.
export function beside(anchor, side, { w, h }) {
  const { x, y, props } = anchor;
  const point = {
    above: { x, y: y - h - frameGap }, below: { x, y: y + props.h + frameGap },
    leftOf: { x: x - w - 80, y }, rightOf: { x: x + props.w + 80, y },
  }[side];
  if (Math.max(Math.abs(point.x), Math.abs(point.y)) > 1e7) throw new Error('Placement exceeds canvas limits.');
  return point;
}

const sameColumn = (a,b) => a.x < b.x + b.w && b.x < a.x + a.w;
export const intersects = (a,b) => sameColumn(a,b) && a.y < b.y + b.h && b.y < a.y + a.h;
export const frameRect = ({ x, y, props }) => ({ x, y, w: props.w, h: props.h });

const measured = z.record(z.string(), z.object({
  x: z.number(), y: z.number(), w: z.number().nonnegative(), h: z.number().nonnegative(),
}));

// Reject distant candidates cheaply. These generous envelopes only rule out
// intersections. Never use estimated geometry to move, size or bind a shape.
function envelope(doc, shape, bindings) {
  const { type, props, x, y, rotation } = shape;
  if (rotation) return;
  const em = ({ s: 18, m: 24, l: 36, xl: 44 }[props.size] ?? 44) * (props.scale ?? 1);
  const text = label(shape);
  if (type === 'text') {
    const extent = em * (4 + 2 * text.replaceAll('\t', '    ').length);
    return { x: x - em, y: y - em, w: Math.max(props.w, extent) + 2 * em, h: extent + 2 * em };
  }
  if (type !== 'arrow' || props.kind !== 'arc') return;
  const ends = { start: props.start, end: props.end };
  const rects = [];
  for (const binding of bindings.get(shape.id) ?? []) {
    const target = doc.records[binding.toId];
    if (target.parentId !== shape.parentId || target.rotation || !['geo','frame','image','video','note'].includes(target.type)) return;
    rects.push(savedBox(target));
    delete ends[binding.props.terminal];
  }
  for (const point of Object.values(ends)) rects.push({ x: x + point.x, y: y + point.y, w: 0, h: 0 });
  const left = Math.min(...rects.map(b => b.x)), top = Math.min(...rects.map(b => b.y));
  const right = Math.max(...rects.map(b => b.x + b.w)), bottom = Math.max(...rects.map(b => b.y + b.h));
  const margin = Math.abs(props.bend) + em;
  const dx = margin + em * text.length;
  const dy = margin + (text ? em * text.split('\n').length : 0);
  return { x: left - dx, y: top - dy, w: right - left + 2 * dx, h: bottom - top + 2 * dy };
}

export async function obstacles(doc, parentId, shapes, panels, thread, regions) {
  const unknown = [], boxes = new Map(), bindings = new Map();
  if (regions && !regions.length) return boxes;
  for (const binding of doc.bindings) {
    if (!bindings.has(binding.fromId)) bindings.set(binding.fromId, []);
    bindings.get(binding.fromId).push(binding);
  }
  for (const shape of shapes) {
    if (!shape.rotation && ['geo','frame','image','video','note'].includes(shape.type)) {
      boxes.set(shape.id, savedBox(shape));
      continue;
    }
    const area = envelope(doc, shape, bindings);
    if (!regions || !area || regions.some(region => intersects(region, area))) unknown.push(shape.id);
  }
  if (unknown.length) {
    const panel = panels?.active?.(thread).find(p => p.boardId === doc.boardId);
    if (!panel) throw problem('MEASUREMENT_REQUIRED', 'Open a live panel to check obstacles.',
      'Open this board in its original conversation and retry.');
    const { value } = await panels.command(thread, panel.panelId, {
      command: 'measure', boardId: doc.boardId, revision: doc.revision, parentId,
      pageId: doc.locations.get(parentId)?.pageId ?? parentId, shapeIds: unknown,
    });
    const rects = measured.parse(value);
    for (const id of unknown) {
      if (!Object.hasOwn(rects, id)) throw new Error('Missing obstacle measurement for ' + id);
      boxes.set(id, rects[id]);
    }
  }
  return boxes;
}

// Work only on the staged snapshot. The caller commits the complete plan or nothing.
// Each moved frame can affect lower neighbours, never a separate column.
export async function planFrame(doc, frame, old, reflow, panels, thread, explicit = false) {
  const bounds = frameRect(frame);
  const issues = new Set(), moves = [];
  const report = () => ({ frameBounds: bounds, moves, issues: [...issues] });
  if (frame.rotation || !frame.parentId.startsWith('page:')) {
    if (reflow) throw new Error('Reflow requires an unrotated page frame.');
    return report();
  }
  if (old && bounds.w <= old.w && bounds.h <= old.h) return report();
  const peers = doc.children(frame.parentId).filter(s => s.id !== frame.id);
  const frames = peers.filter(s => s.type === 'frame' && !s.rotation);
  const changed = [bounds];
  for (const peer of frames.sort((a,b) => a.y - b.y || a.x - b.x)) {
    const b = frameRect(peer);
    let y = b.y;
    for (const a of changed) {
      if (!sameColumn(a,b)) continue;
      // Resizing keeps the top-left fixed. An existing intersection is safe
      // only while its right and bottom edges stay inside the old footprint.
      if (a === bounds && old && intersects(old,b) &&
          Math.min(a.x + a.w, b.x + b.w) <= old.x + old.w &&
          Math.min(a.y + a.h, b.y + b.h) <= old.y + old.h) continue;
      // Leave narrow gaps alone when neither facing edge has moved.
      if (a === bounds && old && sameColumn(old,b) &&
          (b.y + b.h <= old.y || (b.y >= old.y + old.h && a.h <= old.h))) continue;
      if ((a === bounds && b.y + b.h + frameGap <= a.y) || a.y + a.h + frameGap <= b.y) continue;
      // Explicit coordinates override automatic spacing. Legacy tight stacks
      // can still grow into free space. Never permit a body collision.
      if (!intersects(a,b) && (explicit || (!reflow && old && sameColumn(old,b) &&
          b.y >= old.y + old.h && b.y - old.y - old.h < frameGap))) continue;
      if (!reflow || !old || b.y < old.y + old.h || (a === bounds && !sameColumn(old,b))) {
        issues.add((intersects(a,b) ? 'frame-overlap:' : 'frame-gap:') + peer.id);
        continue;
      }
      y = Math.max(y, a.y + a.h + frameGap);
    }
    if (y === b.y) continue;
    if (!sameColumn(bounds,b)) issues.add('cross-column:' + peer.id);
    else if (doc.locations.get(peer.id).locked) issues.add('locked-frame:' + peer.id);
    else if (Math.abs(y) > 1e7 || moves.length >= 499) issues.add('layout-limit:' + peer.id);
    else {
      moves.push({ id: peer.id, from: peer.y, to: y });
      peer.y = y;
      changed.push(frameRect(peer));
    }
  }
  // Check the new footprint only. A label touching an existing edge
  // should not block unrelated growth on the opposite edge.
  const regions = changed.slice(old ? 1 : 0).map(r => ({ ...r, y: r.y - 98, h: r.h + 98 }));
  if (old && bounds.h > old.h) regions.push({ ...bounds, y: old.y + old.h, h: bounds.h - old.h });
  if (old && bounds.w > old.w) regions.push({
    x: old.x + old.w, y: old.y - 98, w: bounds.w - old.w, h: Math.min(bounds.h, old.h) + 98,
  });
  const loose = peers.filter(s => s.type !== 'frame' || s.rotation);
  const boxes = await obstacles(doc, frame.parentId, loose, panels, thread, regions);
  for (const [id, box] of boxes) {
    if (regions.some(r => intersects(r, box))) issues.add('obstructed:' + id);
  }
  return report();
}

export function requirePlacement(plan) {
  if (!plan.issues.length) return;
  throw problem('FRAME_BLOCKED', 'Frame placement blocked by ' + plan.issues.join(', '),
    'Check the listed obstacles. Use a free position or preview reflow for growth in a vertical stack.', plan);
}
