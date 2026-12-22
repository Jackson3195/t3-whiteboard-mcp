import { previewFields, withPreview } from './preview.mjs';
import { mapHighlights } from '../shared/highlights.mjs';
import { obstacles, intersects, planFrame, frameRect, requirePlacement } from './placement.mjs';
import { codeChanges, setCode } from './code.mjs';
import { codeOptions, maxCode } from '../shared/code.mjs';
import { label } from '../shared/selection.mjs';
import { isDeepStrictEqual } from 'node:util';
import { DefaultColorStyle, DefaultSizeStyle, toRichText } from '@tldraw/tlschema';
import { z } from 'zod';
import { documentFor, schema } from './document.mjs';

const coord = z.number().min(-1e7).max(1e7).optional();
const length = z.number().positive().max(1e5).optional();

function distinct(ids) {
  const selected = new Set(ids);
  if (selected.size !== ids.length) throw new Error('Specify each shape ID only once.');
  return selected;
}

// The API uses the parent's coordinates. Stored terminals are relative to
// the arrow's own (possibly rotated) origin, including inside a frame.
function endpoint(shape, terminal, x, y, bindings) {
  if (x === undefined && y === undefined) return;
  if (x === undefined || y === undefined) throw new Error('Supply both coordinates for the ' + terminal + ' endpoint.');
  if (bindings.some(b => b.props.terminal === terminal)) {
    throw new Error('Detach the bound ' + terminal + ' endpoint in the editor first: ' + shape.id);
  }
  const dx = x - shape.x, dy = y - shape.y;
  const cos = Math.cos(shape.rotation), sin = Math.sin(shape.rotation);
  shape.props[terminal] = { x: cos * dx + sin * dy, y: cos * dy - sin * dx };
}

async function edit(doc, { changes, reflow, dryRun }, panels, thread) {
  const affected = new Map();
  const grown = [];
  const shapeIds = changes.map(c => c.shapeId);
  distinct(shapeIds);
  const originals = shapeIds.map(id => structuredClone(doc.shape(id, true)));
  const bindings = new Map();
  for (const b of Object.values(doc.records)) {
    if (b.typeName !== 'binding') continue;
    if (!bindings.has(b.fromId)) bindings.set(b.fromId, []);
    bindings.get(b.fromId).push(b);
  }
  for (const { shapeId, ...patch } of changes) {
    const shape = doc.shape(shapeId, true);
    const { props, type } = shape;
    if (!Object.keys(patch).length) throw new Error('No changes supplied for ' + shapeId);
    if (codeOptions(shape)) {
      const { replace, ...settings } = patch;
      const { code: source, ...options } = settings;
      const original = label(shape);
      let code = source ?? original;
      if (replace) {
        const { find, replacement } = replace;
        const at = original.indexOf(find);
        if (source !== undefined || at < 0 || at !== original.lastIndexOf(find)) {
          throw new Error('Use replace without code and provide exactly one matching substring. Read the code for context.');
        }
        code = original.slice(0,at) + replacement + original.slice(at + find.length);
        if (code.length > maxCode) throw new Error('Replacement exceeds the code length limit.');
      }
      const highlights = codeOptions(shape).highlightLines;
      if (options.highlightLines === undefined && highlights?.length && code !== original) {
        const mapped = mapHighlights(original, code, highlights, replace);
        if (mapped.lost) throw new Error('Ambiguous code edit. Supply updated highlightLines or [] to clear them.');
        options.highlightLines = mapped.lines;
      }
      const old = frameRect(shape);
      if (Object.keys(options).some(k => !(k in codeChanges))) throw new Error('Use code, language, filename, lineNumbers or highlightLines.');
      const parent = doc.records[shape.parentId];
      if (parent.type === 'frame' && !affected.has(parent.id)) affected.set(parent.id, frameRect(parent));
      if (parent.type === 'frame') doc.frame(parent.id, true);
      setCode(doc, shape, code, { ...codeOptions(shape), ...options }, {
        preserveHighlights: code === original && options.highlightLines === undefined,
      });
      if (shape.props.w > old.w || shape.props.h > old.h) grown.push(shape);
      schema.types.shape.validate(shape);
      continue;
    }
    if (patch.replace || Object.keys(patch).some(k => k in codeChanges)) throw new Error('Code settings require a code block.');
    if (type === 'frame') throw new Error('Use frame_update for ' + shapeId);
    const { text, color, size, w, h, dashed, x1, y1, x2, y2 } = patch;
    const endpoints = [x1, y1, x2, y2].some(v => v !== undefined);
    if (endpoints && type !== 'arrow') throw new Error('Only arrows have endpoints: ' + shapeId);
    if ((w !== undefined || h !== undefined) && type !== 'geo') {
      throw new Error('Only geo shapes accept w or h: ' + shapeId);
    }
    if (text !== undefined) {
      if (!['text', 'note', 'geo', 'arrow'].includes(type)) throw new Error('No editable label on ' + shapeId);
      if (type === 'text' && !text.trim()) throw new Error('Use board_delete to remove a text shape.');
      props.richText = toRichText(text);
      if (type === 'note') props.textLastEditedBy = null;
    }
    for (const [key, value] of Object.entries({ color, size, w, h })) {
      if (value === undefined) continue;
      if (!Object.hasOwn(props, key)) throw new Error('Unsupported ' + key + ' on ' + shapeId);
      props[key] = value;
    }
    if (dashed !== undefined) {
      if (!['geo', 'arrow'].includes(type)) throw new Error('Only geo shapes and arrows accept dashed.');
      props.dash = dashed ? 'dashed' : 'solid';
    }
    if (type === 'geo' && h !== undefined) props.growY = 0;
    if (type === 'note' && (text !== undefined || size !== undefined)) {
      props.growY = 0;
      props.fontSizeAdjustment = 1;
    }
    if (endpoints) {
      const attached = bindings.get(shapeId) ?? [];
      endpoint(shape, 'start', x1, y1, attached);
      endpoint(shape, 'end', x2, y2, attached);
      if (!attached.length && Math.hypot(props.start.x - props.end.x, props.start.y - props.end.y) < 1e-8) {
        throw new Error('Arrow endpoints must differ: ' + shapeId);
      }
    }
    schema.types.shape.validate(shape);
  }
  for (const shape of grown) {
    const region = frameRect(shape);
    if (shape.rotation || doc.records[shape.parentId].type === 'group') throw new Error('Cannot safely expand rotated or grouped code.');
    // A bound arrow's old terminal lies inside the expanded block. It
    // follows the block in tldraw. Other arrows and all cards remain solid.
    const siblings = doc.children(shape.parentId).filter(s => s.id !== shape.id &&
      !(s.type === 'arrow' && bindings.get(s.id)?.some(b => b.toId === shape.id)));
    const boxes = await obstacles(doc, shape.parentId, siblings, panels, thread, [region]);
    for (const [id,b] of boxes) if (intersects(region,b)) throw new Error('Code growth blocked by ' + id);
  }
  const growing = [...affected].filter(([id, old]) => {
    const { w, h } = doc.frame(id).props;
    return w > old.w || h > old.h;
  });
  if (reflow && (!affected.size || growing.length > 1)) throw new Error('Reflow requires code growth in at most one frame.');
  const plans = [];
  for (const [id, old] of growing) {
    plans.push(await planFrame(doc, doc.frame(id, true), old, reflow, panels, thread));
  }
  const details = plans.length ? { plans } : {};
  if (dryRun) return { ...doc.unchanged(), ...details, dryRun, shapeIds };
  for (const plan of plans) requirePlacement(plan);
  const same = !plans.length && originals.every(s => isDeepStrictEqual(s, doc.records[s.id]));
  return { ...(same ? doc.unchanged() : doc.commit()), ...details, shapeIds };
}

function remove(doc, shapeIds) {
  const selected = distinct(shapeIds);
  const groups = new Set();
  for (const id of selected) {
    const shape = doc.shape(id, true);
    const child = doc.children(id).find(c => !selected.has(c.id));
    if (child) {
      throw new Error('Container has unselected children including ' + child.id +
        '. List all descendants to delete them or use frame_remove to keep frame contents.');
    }
    if (!selected.has(shape.parentId) && doc.records[shape.parentId].type === 'group') {
      groups.add(shape.parentId);
    }
  }
  for (const id of groups) {
    if (doc.children(id).filter(c => !selected.has(c.id)).length < 2) {
      throw new Error('Ungroup first to avoid leaving fewer than two members in ' + id);
    }
  }
  // A surviving bound arrow needs editor geometry to detach it correctly.
  // Never silently remove that arrow or leave its binding dangling.
  const bindingIds = [];
  for (const b of Object.values(doc.records)) {
    if (b.typeName !== 'binding' || (!selected.has(b.fromId) && !selected.has(b.toId))) continue;
    if (!selected.has(b.fromId)) {
      throw new Error('Detach the arrow ' + b.fromId + ' from ' + b.toId + ' or explicitly include it in the deletion.');
    }
    schema.types.binding.validate(b);
    bindingIds.push(b.id);
  }
  for (const id of [...bindingIds, ...shapeIds]) delete doc.records[id];
  return { ...doc.commit(), shapeIds, bindingIds };
}

export function registerShapes(tool, store, thread, panels, id) {
  const write = { boardId: id, expectedRevision: z.int().positive() };
  function load(args) {
    return documentFor(store, thread, args);
  }
  tool('board_edit', 'Edit saved shapes in place in one revision. Use replace {find,replacement} for a unique code substring. One change per shapeId. Use frame_update for frames and board_move to reposition. Arrow endpoints are unbound pairs x1,y1 or x2,y2 in parent coordinates.', {
    ...write, ...previewFields,
    reflow: z.boolean().optional().describe('Allow lower frames to move when at most one code frame grows'),
    dryRun: z.boolean().optional(),
    changes: z.array(z.strictObject({
      shapeId: id, ...codeChanges,
      replace: z.strictObject({ find:z.string().min(1).max(maxCode), replacement:z.string().max(maxCode) })
        .optional().describe('Replace exactly one literal match in code. Omit code.'),
      text: z.string().max(2000).optional().describe('Replace the entire note, text, geo or arrow label with plain text.'),
      color: z.enum(DefaultColorStyle.values).optional(),
      size: z.enum(DefaultSizeStyle.values).optional(),
      w: length.describe('Geo width'), h: length.describe('Geo height'),
      dashed: z.boolean().optional().describe('Geo or arrow'),
      x1: coord, y1: coord, x2: coord, y2: coord,
    })).min(1).max(500),
  }, args => withPreview(store,thread,panels,args, db=>edit(documentFor(db,thread,args),args,panels,thread)), false);
  tool('board_delete', 'Delete only the listed saved shapes in one revision. Include all descendants of deleted containers. Surviving arrows bound to deleted targets block deletion. Use frame_remove to unwrap.', {
    ...write, shapeIds: z.array(id).min(1).max(500),
  }, args => remove(load(args), args.shapeIds), false, { destructiveHint: true });
}
