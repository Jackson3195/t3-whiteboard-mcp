import { validateCode } from './code.mjs';
import { conflict } from './errors.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createTLSchema } from '@tldraw/tlschema';
import { sortByIndex } from '@tldraw/utils';

export const schema = createTLSchema();

// Store reads return private JSON copies. All mutations, including those that
// await measurements, commit against the revision we read, never a newer one.
export function documentFor(store, thread, { boardId = 'default', expectedRevision }) {
  // Reject a duplicate create before trying to measure against revision zero.
  // The commit still checks for concurrent creators after measurement.
  if (expectedRevision === 0) {
    const current = store.currentRevision(thread, boardId);
    if (current) throw conflict(boardId, 0, current);
  }
  const { snapshot, revision } = expectedRevision === 0 ? { snapshot: {}, revision: 0 } : store.read(thread, boardId);
  if (expectedRevision !== undefined && expectedRevision !== revision) {
    throw conflict(boardId, expectedRevision, revision);
  }
  if (!Object.keys(snapshot).length) {
    const doc = schema.types.document.create({ id: 'document:document' });
    const page = schema.types.page.create({ id: 'page:page', name: 'Page 1', index: 'a1' });
    snapshot.store = { [doc.id]: doc, [page.id]: page };
    snapshot.schema = schema.serialize();
  }
  const index = indexDocument(snapshot);
  function unchanged() {
    store.requireClean?.(boardId);
    const current = store.currentRevision(thread, boardId);
    if (current !== revision) throw conflict(boardId, revision, current);
    return { boardId, revision, unchanged: true };
  }
  function commit() {
    return store.update(thread, { boardId, expectedRevision: revision, snapshot });
  }
  return { boardId, revision, ...index, commit, unchanged };
}

// tlschema validates only the rich text envelope. Check the nested TipTap
// nodes before accepting a replacement that the editor or search cannot read.
function validText(node, depth = 0) {
  if (depth > 128 || !node || typeof node.type !== 'string' || !node.type) return false;
  if ((depth === 0) !== (node.type === 'doc')) return false;
  if (node.marks !== undefined && (!Array.isArray(node.marks) ||
      node.marks.some(mark => typeof mark?.type !== 'string' || !mark.type))) return false;
  if (node.type === 'text') return typeof node.text === 'string' && node.text.length > 0 && node.content === undefined;
  if (node.text !== undefined) return false;
  if (node.content === undefined) return depth > 0;
  return Array.isArray(node.content) && node.content.every(child => validText(child, depth + 1));
}

// Keep old documents accessible for targeted repairs. Only replacements
// must pass these additional checks on every page and shape.
export function validateReplacement(snapshot) {
  const { records, pages, shapes } = indexDocument(snapshot);
  if (new Set(pages.map(page => page.index)).size !== pages.length) {
    throw new Error('Duplicate page index.');
  }
  for (const { id, type, props } of shapes) {
    validateCode(records[id]);
    if (props.richText !== undefined && !validText(props.richText)) {
      throw new Error('Invalid rich text in ' + id);
    }
    if (props.assetId != null) {
      const asset = records[props.assetId];
      if (asset?.typeName !== 'asset' || asset.type !== type) {
        throw new Error('Missing or incompatible asset for ' + id);
      }
    }
  }
}

export function indexDocument(snapshot) {
  const records = snapshot.store;
  if (!records?.['document:document'] || !isDeepStrictEqual(snapshot.schema, schema.serialize())) {
    throw new Error('Requires a current tldraw document. Open and save it in the editor first.');
  }
  if (records['document:document'].typeName !== 'document') throw new Error('Missing tldraw document.');
  const bindings = [];
  const pages = [];
  const children = new Map();
  const shapes = [];
  for (const [id, record] of Object.entries(records)) {
    if (record?.id !== id) throw new Error('Invalid document record ID.');
    const type = schema.types[record.typeName];
    if (type?.scope !== 'document') throw new Error('Save the document only. Invalid record ' + id);
    type.validate(record);
    if (record.typeName === 'document' && id !== 'document:document') throw new Error('Unexpected document record.');
    if (['shape', 'page'].includes(record.typeName) &&
        (id.length > 256 || id.trim() !== id || /[\x00-\x1f]/.test(id))) {
      throw new Error('Page and shape IDs must be addressable by MCP.');
    }
    if (record.typeName === 'page') pages.push(record);
    if (record.typeName === 'binding') bindings.push(record);
    if (record.typeName !== 'shape') continue;
    shapes.push(record);
    if (!children.has(record.parentId)) children.set(record.parentId, []);
    children.get(record.parentId).push(record);
  }
  if (!pages.length) throw new Error('Missing tldraw page.');
  for (const [parentId, siblings] of children) {
    const parent = records[parentId];
    if (parent?.typeName !== 'page' && !(parent?.typeName === 'shape' && ['frame', 'group'].includes(parent.type))) {
      throw new Error('Invalid parent ' + parentId);
    }
    siblings.sort(sortByIndex);
    if (siblings.some((s, i) => siblings[i - 1]?.index === s.index)) throw new Error('Duplicate sibling index.');
  }
  // Walk from pages so cycles and missing parents cannot hang a tool call.
  const locations = new Map();
  const pending = pages.map(page => ({ id: page.id, pageId: page.id, locked: false }));
  for (const { id, pageId, locked } of pending) {
    for (const shape of children.get(id) ?? []) {
      const location = { id: shape.id, pageId, locked: locked || shape.isLocked };
      locations.set(shape.id, location);
      pending.push(location);
    }
  }
  if (locations.size !== shapes.length) throw new Error('Invalid parent or cycle in shape hierarchy.');

  const terminals = new Set();
  for (const binding of bindings) {
    const { fromId, toId, props } = binding;
    if (!locations.has(fromId) || !locations.has(toId) || fromId === toId ||
        locations.get(fromId).pageId !== locations.get(toId).pageId ||
        records[fromId].type !== 'arrow' || terminals.has(fromId + ':' + props.terminal)) {
      throw new Error('Invalid arrow binding ' + binding.id);
    }
    terminals.add(fromId + ':' + props.terminal);
  }

  function shape(id, writable = false) {
    const location = locations.get(id);
    if (!location) throw new Error('Unknown shape ' + id);
    if (writable && location.locked) throw new Error('Locked shape or ancestor of ' + id);
    return records[id];
  }
  function frame(id, writable = false) {
    const value = shape(id, writable);
    if (value.type !== 'frame') throw new Error('Expected a frame ID, received ' + id);
    return value;
  }
  function target(pageId, frameId) {
    if (frameId) {
      frame(frameId, true);
      const actual = locations.get(frameId).pageId;
      if (pageId && pageId !== actual) throw new Error('The frame does not belong to that pageId.');
      return { parentId: frameId, pageId: actual };
    }
    if (!pageId && pages.length === 1) pageId = pages[0].id;
    if (!pages.some(p => p.id === pageId)) throw new Error('Specify a valid pageId from board_read.');
    return { parentId: pageId, pageId };
  }
  return { records, shapes, pages, bindings, locations, shape, frame, target,
    children: id => children.get(id) ?? [] };
}

export function move(store, thread, args) {
  const { shapeIds, dx, dy } = args;
  const doc = documentFor(store, thread, args);
  const selected = new Set(shapeIds);
  for (const id of selected) {
    const shape = doc.shape(id, true);
    let parent = doc.records[shape.parentId];
    while (parent.typeName === 'shape' && !selected.has(parent.id)) parent = doc.records[parent.parentId];
    if (selected.has(parent.id)) continue;
    if (!Number.isFinite(shape.x + dx) || !Number.isFinite(shape.y + dy)) throw new Error('Invalid position.');
    shape.x += dx;
    shape.y += dy;
  }
  return doc.commit();
}
