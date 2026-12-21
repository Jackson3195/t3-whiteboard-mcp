import { frameOrigin, anchorFor, beside, relativeSpec, planFrame, requirePlacement, frameRect } from './placement.mjs';
import { DefaultColorStyle } from '@tldraw/tlschema';
import { getIndexAbove, getIndicesAbove, getIndicesBetween, sortByIndex } from '@tldraw/utils';
import { z } from 'zod';
import { documentFor, schema } from './document.mjs';

const bounds = z.strictObject({
  x: z.number().finite(), y: z.number().finite(),
  w: z.number().nonnegative(), h: z.number().nonnegative(),
});
const dimensions = bounds.extend({ w: z.number().positive(), h: z.number().positive() });

function list(doc, pageId) {
  if (pageId) doc.target(pageId);
  const frames = doc.shapes.filter(s => s.type === 'frame').map(s => {
    const { pageId, locked } = doc.locations.get(s.id);
    const { name, color, w, h } = s.props;
    return { frameId: s.id, name, color, pageId, parentId: s.parentId,
      x: s.x, y: s.y, rotation: s.rotation, w, h, locked, childIds: doc.children(s.id).map(c => c.id) };
  });
  return { boardId: doc.boardId, revision: doc.revision, frames: frames.filter(f => !pageId || f.pageId === pageId) };
}

// tldraw can change an arrow's parent or z-order when a bound target moves
// between containers. Only accept complete, stable sets of bindings.
export function checkBindings(doc, roots, removedId) {
  const inside = new Set(roots.map(s => s.id));
  for (const id of inside) for (const child of doc.children(id)) inside.add(child.id);
  const arrows = new Map();
  for (const binding of Object.values(doc.records)) {
    if (binding.typeName !== 'binding') continue;
    const { fromId, toId } = binding;
    if (removedId && (toId === removedId || fromId === removedId)) {
      throw new Error('Detach binding ' + binding.id + ' from frame before removing it. Shape ' + fromId);
    }
    if (!inside.has(fromId) && !inside.has(toId)) continue;
    if (!inside.has(fromId) || !inside.has(toId)) {
      throw new Error('Binding crosses the frame boundary. Include the arrow and all its targets together: ' + fromId + ', ' + toId);
    }
    if (binding.type !== 'arrow') throw new Error('Unsupported binding ' + binding.id);
    schema.types.binding.validate(binding);
    if (!arrows.has(fromId)) arrows.set(fromId, []);
    arrows.get(fromId).push(doc.shape(toId));
  }
  for (const [id, targets] of arrows) {
    const arrow = doc.shape(id);
    // A single bound terminal must share its target's parent. For a pair
    // resolve their lowest common container and the siblings below the arrow.
    const paths = targets.map(shape => {
      const path = [shape];
      while (doc.locations.has(path.at(-1).parentId)) path.push(doc.shape(path.at(-1).parentId));
      return path.reverse();
    });
    let level = 0;
    if (paths.length === 1) level = paths[0].length - 1;
    else if (paths.length === 2) {
      while (paths[0][level] === paths[1][level] && paths[0][level + 1] && paths[1][level + 1]) level++;
    }
    const siblings = paths.map(path => path[level]);
    if (arrow.type !== 'arrow' || paths.length > 2 || siblings.some(s => s.parentId !== arrow.parentId)
      || (siblings.length === 2 && siblings[0] === siblings[1] && siblings[0].type === 'frame')) {
      throw new Error('Cannot preserve bound arrow parent for ' + id);
    }
    const top = siblings.sort(sortByIndex).at(-1);
    if (arrow.index <= top.index || doc.children(arrow.parentId).some(s =>
      inside.has(s.id) && s.type !== 'arrow' && s.index > top.index && s.index < arrow.index)) {
      throw new Error('Cannot preserve bound arrow stacking order for ' + id);
    }
  }
}

function rectangleFromMeasurements(value, ids, padding) {
  const measured = z.record(z.string(), bounds).parse(value);
  if (Object.keys(measured).length !== ids.length || ids.some(id => !Object.hasOwn(measured, id))) {
    throw new Error('Panel measurements did not match the selection.');
  }
  const boxes = Object.values(measured);
  const x = Math.min(...boxes.map(b => b.x)) - padding;
  const y = Math.min(...boxes.map(b => b.y)) - padding;
  return dimensions.parse({ x, y,
    w: Math.max(1, Math.max(...boxes.map(b => b.x + b.w)) + padding - x),
    h: Math.max(1, Math.max(...boxes.map(b => b.y + b.h)) + padding - y) });
}

async function create(doc, args, command, panels, thread) {
  const { name, color = 'black', shapeIds, parentFrameId, pageId, x, y, w, h, padding, panelId } = args;
  let target, rect, index;
  let children = [];
  if (shapeIds) {
    if ([parentFrameId, pageId, x, y, w, h, args.relative].some(v => v !== undefined)) {
      throw new Error('Use shapeIds alone to wrap shapes. Their parent and geometry are inferred.');
    }
    if (new Set(shapeIds).size !== shapeIds.length) throw new Error('Duplicate shape IDs.');
    children = shapeIds.map(id => doc.shape(id, true)).sort(sortByIndex);
    const parentId = children[0].parentId;
    if (children.some(c => c.parentId !== parentId)) throw new Error('Wrap only siblings with the same parent.');
    if (doc.records[parentId].type === 'group') {
      throw new Error('Wrap the whole group or ungroup it before framing its members.');
    }
    target = doc.locations.has(parentId) ? doc.target(undefined, parentId) : doc.target(parentId);
    checkBindings(doc, children);
    const result = await command('measure', { shapeIds, parentId, pageId: target.pageId });
    rect = rectangleFromMeasurements(result.value, shapeIds, padding ?? 32);
    index = children.at(-1).index;
  } else {
    if (padding !== undefined || panelId) throw new Error('padding and panelId require shapeIds.');
    const anchor = anchorFor(doc, pageId, args);
    if (anchor && parentFrameId) throw new Error('Relative placement requires a page frame.');
    target = doc.target(anchor?.parentId ?? pageId, parentFrameId);
    if (!w || !h || (parentFrameId && (x === undefined || y === undefined))) throw new Error('Supply x, y, w, h or shapeIds to wrap.');
    rect = dimensions.parse({ ...(anchor ? beside(anchor, args.relative.side, args) : await frameOrigin(doc, target.pageId, args, panels, thread)), w, h });
    index = getIndexAbove(doc.children(target.parentId).at(-1)?.index ?? 'a0');
  }
  const frame = schema.types.shape.create({
    type: 'frame', parentId: target.parentId, index, x: rect.x, y: rect.y,
    props: { name, color, w: rect.w, h: rect.h },
  });
  doc.records[frame.id] = schema.types.shape.validate(frame);
  for (const child of children) {
    child.parentId = frame.id;
    child.x -= frame.x;
    child.y -= frame.y;
    schema.types.shape.validate(child);
  }
  const manual = !shapeIds && !parentFrameId && x !== undefined && y !== undefined;
  if (args.allowOverlap && !manual) throw new Error('allowOverlap requires explicit page coordinates.');
  if (args.relative || (manual && !args.allowOverlap)) {
    requirePlacement(await planFrame(doc, frame, null, false, panels, thread, manual));
  }
  return { ...doc.commit(), frameId: frame.id, ...target, ...rect };
}

function remove(doc, frameId) {
  const frame = doc.frame(frameId, true);
  const children = doc.children(frameId);
  for (const child of children) doc.shape(child.id, true);
  if (doc.records[frame.parentId].type === 'group' &&
      doc.children(frame.parentId).length - 1 + children.length < 2) {
    throw new Error('Ungroup the parent before removing this frame to preserve the other members.');
  }
  checkBindings(doc, children, frameId);
  const above = doc.children(frame.parentId).find(s => s.index > frame.index);
  const indexes = above ? getIndicesBetween(frame.index, above.index, children.length)
    : getIndicesAbove(frame.index, children.length);
  const cos = Math.cos(frame.rotation), sin = Math.sin(frame.rotation);
  for (const [i, child] of children.entries()) {
    const { x, y } = child;
    child.x = frame.x + cos * x - sin * y;
    child.y = frame.y + sin * x + cos * y;
    child.rotation += frame.rotation;
    child.index = indexes[i];
    child.parentId = frame.parentId;
    schema.types.shape.validate(child);
  }
  delete doc.records[frameId];
  return { ...doc.commit(), frameId, parentId: frame.parentId, childIds: children.map(c => c.id) };
}

export function registerFrames(tool, store, thread, panels, id) {
  const boardId = id.optional().describe('Defaults to default');
  const read = { boardId, pageId: id.optional() };
  const write = { boardId, expectedRevision: z.int().positive() };
  const size = z.number().positive().optional();
  const color = z.enum(DefaultColorStyle.values).optional();
  const panelId = id.optional().describe('Choose from board_list when multiple panels show this board');
  const load = args => documentFor(store, thread, args);
  function send(doc, args, command, payload) {
    if (!panels) throw new Error('A live side panel is required.');
    return panels.command(thread, args.panelId, {
      command, boardId: doc.boardId, revision: doc.revision, ...payload,
    });
  }
  tool('frame_list', 'List native frames and direct child IDs, optionally by page. Positions are relative to each parent.',
    read, args => list(load(args), args.pageId));
  tool('frame_create', 'Create a named frame with w, h. Omit x and y to append below page content. For parentFrameId supply local x and y. Alternatively wrap sibling shapeIds in a synced side panel with optional padding (default 32).', {
    allowOverlap: z.boolean().optional().describe('Only for deliberately overlapping an empty page frame at explicit x and y'),
    ...write, name: id, color, relative: relativeSpec, pageId: id.optional(), parentFrameId: id.optional(),
    x: z.number().optional(), y: z.number().optional(), w: size, h: size,
    shapeIds: z.array(id).min(1).max(500).optional(), padding: z.number().nonnegative().optional(), panelId,
  }, args => {
    const doc = load(args);
    return create(doc, args, (command, payload) => send(doc, args, command, payload), panels, thread);
  }, false);
  tool('frame_update', 'Rename, recolor or resize a frame. Preview resizing with dryRun. Use reflow:true to move affected lower frames on growth. Shrinking clips contents.', {
    ...write, frameId: id, name: id.optional(), color, w: size, h: size,
    reflow: z.boolean().optional(), dryRun: z.boolean().optional(),
  }, async ({ frameId, boardId, expectedRevision, dryRun, reflow, ...props }) => {
    if (!Object.keys(props).length) throw new Error('Supply a name, color, width or height.');
    const doc = load({ boardId, expectedRevision });
    const frame = doc.frame(frameId, true);
    const old = frameRect(frame);
    Object.assign(frame.props, props);
    schema.types.shape.validate(frame);
    const plan = await planFrame(doc, frame, old, reflow, panels, thread);
    if (dryRun) return { ...doc.unchanged(), dryRun, frameId, ...plan };
    requirePlacement(plan);
    return { ...doc.commit(), frameId, ...plan };
  }, false);
  tool('frame_remove', 'Unwrap a frame. Preserve contents in its original parent and reveal clipped portions.',
    { ...write, frameId: id }, args => remove(load(args), args.frameId), false);
  tool('frame_focus', 'Zoom a connected side panel to a saved frame without saving or changing the drawing.',
    { boardId, frameId: id, panelId }, async args => {
      const doc = load(args);
      const { id: frameId } = doc.frame(args.frameId);
      const { pageId } = doc.locations.get(frameId);
      const result = await send(doc, args, 'focus', { frameId, pageId });
      return { boardId: doc.boardId, revision: doc.revision, frameId, pageId, panelId: result.panelId };
    }, false);
}
