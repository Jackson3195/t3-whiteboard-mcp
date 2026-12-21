import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { modes, planLayout } from '../shared/layout.mjs';
import { documentFor, schema } from './document.mjs';

const measurement = z.strictObject({
  x: z.number(), y: z.number(), w: z.number().nonnegative(), h: z.number().nonnegative(),
  growY: z.number().nonnegative().max(100000).optional(),
});

// Without a live panel only use saved boxes. In particular, auto-sized
// text records store a placeholder width and cannot be positioned safely.
export function savedBox(shape) {
  const { id, x, y, props, type } = shape;
  if (!shape.rotation) {
    if (type === 'note') return { x, y, w: 200 * props.scale, h: (200 + props.growY) * props.scale };
    if (['geo', 'frame', 'image', 'video'].includes(type) && props.w > 0 && props.h > 0) {
      return { x, y, w: props.w, h: props.h + (props.growY ?? 0) };
    }
  }
  throw new Error('Open a live side panel to measure ' + id);
}

async function layout(store, thread, panels, args) {
  const { boardId, shapeIds, frameId, panelId, mode, columns, gap, padding } = args;
  if (!!frameId === !!shapeIds) throw new Error('Specify either frameId or shapeIds.');
  if (!frameId && padding !== undefined) throw new Error('padding requires frameId.');
  const doc = documentFor(store, thread, args);
  const frame = frameId ? doc.frame(frameId, true) : undefined;
  const ids = shapeIds ?? doc.children(frameId).map(s => s.id);
  if (!ids.length || ids.length > 500) throw new Error('Arrange between 1 and 500 shapes.');
  const shapes = ids.map(id => doc.shape(id, true));
  const parentId = shapes[0].parentId;
  if (shapes.some(s => s.parentId !== parentId)) throw new Error('Layout requires siblings.');
  if (doc.records[parentId].type === 'group') throw new Error('Select the entire group.');
  const nodes = shapes.filter(s => s.type !== 'arrow');
  const live = () => panels?.active?.(thread).filter(p => p.boardId === boardId) ?? [];
  const usePanel = !!panelId || live().length > 0;
  let measurements;
  if (usePanel) {
    if (!panels) throw new Error('Open a live side panel first.');
    const result = await panels.command(thread, panelId, {
      command: 'layout', boardId, revision: doc.revision, pageId: doc.locations.get(ids[0]).pageId,
      parentId, shapeIds: nodes.map(s => s.id),
    });
    store.requireClean(boardId);
    measurements = z.record(z.string(), measurement).parse(result.value);
    if (Object.keys(measurements).length !== nodes.length || nodes.some(s => !Object.hasOwn(measurements, s.id))) {
      throw new Error('Layout measurements did not match the selection.');
    }
    for (const s of nodes) {
      const { growY } = measurements[s.id];
      if (growY !== undefined && (s.rotation || !['geo', 'note'].includes(s.type) || growY < s.props.growY)) {
        throw new Error('Invalid text measurement for ' + s.id);
      }
    }
  } else {
    measurements = Object.fromEntries(nodes.map(s => [s.id, savedBox(s)]));
  }
  const bindings = Object.values(doc.records).filter(b => b.typeName === 'binding');
  const { bounds, updates } = planLayout({ shapes, bindings, measurements, frame, mode, columns, gap, padding });
  let changed = false;
  for (const { id, props, ...fields } of updates) {
    const shape = doc.shape(id, true);
    changed ||= Object.entries(fields).some(([k,v]) => !isDeepStrictEqual(shape[k],v)) ||
      Object.entries(props ?? {}).some(([k,v]) => !isDeepStrictEqual(shape.props[k],v));
    Object.assign(shape, fields);
    Object.assign(shape.props, props);
    schema.types.shape.validate(shape);
  }
  const details = { mode, shapeIds: ids, bounds, frameId, measurement: usePanel ? 'panel' : 'saved' };
  if (args.dryRun) return { boardId, revision: doc.revision, ...details, dryRun: true, updates };
  return { ...(changed ? doc.commit() : doc.unchanged()), ...details };
}

export function registerLayout(tool, store, thread, panels, id) {
  tool('board_layout', 'Arrange saved sibling shapeIds in order or arrange all direct children of frameId and fit that frame. Use space-frames on page frame shapeIds to open tight vertical gaps without realigning columns. Use rows to preserve existing row bands. Include connectors for flows. Layout separates parallel loose arrows and routes them around selected cards. A clean side panel measures labels, otherwise saved dimensions are used. dryRun previews updates without saving.', {
    boardId: id, expectedRevision: z.int().positive(), mode: z.enum(modes),
    shapeIds: z.array(id).min(1).max(500).optional(), frameId: id.optional(), panelId: id.optional(),
    columns: z.int().min(1).max(500).optional().describe('Grid only. Defaults to the square root rounded up.'),
    gap: z.number().min(0).max(10000).optional().describe('Defaults to 160 px above frames, 32 otherwise or 96 with arrows.'),
    padding: z.number().min(0).max(10000).optional().describe('Frame inset, default 40 px.'),
    dryRun: z.boolean().optional(),
  }, args => layout(store, thread, panels, args), false);
}
