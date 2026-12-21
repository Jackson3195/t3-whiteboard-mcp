import { codeOptions } from '../shared/code.mjs';
import { indexDocument } from './document.mjs';
import { problem } from './errors.mjs';
import { label } from '../shared/selection.mjs';

function selected(panels, thread, boardId, revision, panelId) {
  const matches = (panels?.active?.(thread) ?? []).filter(p =>
    p.boardId === boardId && (!panelId || panelId === p.panelId));
  if (matches.length !== 1) throw problem('PANEL_REQUIRED',
    matches.length ? 'Multiple panels match.' : 'No live panel matches this board.',
    'Use board_list and specify one panelId.');
  const [panel] = matches;
  if (panel.unsaved || panel.revision !== revision) throw problem(panel.unsaved ? 'UNSAVED_CHANGES' : 'STALE_PANEL',
    'Selection has unsaved edits or is stale.', 'Save or sync the panel and check board_list again.');
  if (panel.selectionOverflow) throw problem('SELECTION_OVERFLOW', 'Selection exceeds 500 shapes.',
    'Select at most 500 shapes.', { selectionCount: panel.selectionCount });
  return panel.selectedShapeIds;
}

function compactShape(r) {
  const { id, type, parentId, x, y, isLocked, props = {} } = r;
  if (codeOptions(r)) return { id, type: 'code', parentId, x, y, w: props.w, h: props.h,
    locked: isLocked || undefined, ...codeOptions(r), code: label(r) };
  return { id, type, nodeKey: r.meta?.whiteboardNode, geo: props.geo === 'diamond' ? props.geo : undefined, parentId, x, y, locked: isLocked || undefined, w: props.w, h: props.h,
    name: props.name, rotation: r.rotation, color: props.color, size: props.size, dash: props.dash,
    start: props.start, end: props.end, bend: props.bend || undefined, text: label(r) || undefined };
}

export function readBoard(store, thread, panels, args) {
  const { boardId, revision, compact, scope, panelId, frameId, pageId, type, search, shapeIds, offset = 0 } = args;
  if (panelId && !scope) throw new Error('panelId requires selection scope.');
  if (scope && (revision || shapeIds)) throw new Error('Selection requires the current revision and no shapeIds.');
  const filtered = !!(scope || shapeIds || frameId || pageId || type || search || args.limit || args.offset !== undefined);
  if (filtered && compact === false) throw new Error('Filtered reads return compact shapes only.');
  const board = store.read(thread, boardId, revision);
  if (!filtered && !compact) return board;
  const { snapshot, ...info } = board;
  const records = Object.values(snapshot.store ?? {});
  const pages = records.filter(r => r.typeName === 'page' && (!pageId || r.id === pageId))
    .map(({ id, name }) => ({ id, name }));
  let rows = records.filter(r => r.typeName === 'shape');
  if (filtered) {
    const ids = scope ? selected(panels, thread, boardId, board.revision, panelId) : shapeIds;
    const doc = Object.keys(snapshot).length ? indexDocument(snapshot) : undefined;
    if (pageId && !pages.length) throw new Error('Unknown pageId.');
    if (frameId) {
      if (!doc) throw new Error('Unknown frameId.');
      doc.frame(frameId);
    }
    const wanted = ids && new Set(ids);
    const query = search?.toLowerCase();
    rows = rows.filter(r => {
      if (wanted && !wanted.has(r.id)) return false;
      if (pageId && doc.locations.get(r.id).pageId !== pageId) return false;
      if (type && type !== (codeOptions(r) ? 'code' : r.type)) return false;
      if (query && !(r.props.name || label(r)).toLowerCase().includes(query)) return false;
      if (frameId) {
        let parent = r.parentId;
        while (parent !== frameId && doc.locations.has(parent)) parent = doc.records[parent].parentId;
        if (parent !== frameId) return false;
      }
      return true;
    });
    info.total = rows.length;
    const end = offset + (args.limit ?? 500);
    if (end < rows.length) info.nextOffset = end;
    rows = rows.slice(offset, end);
  }
  const included = new Set(rows.map(r => r.id));
  const bindings = records.filter(r => r.typeName === 'binding' &&
    (!filtered || included.has(r.fromId) || included.has(r.toId))).map(b => ({
    id: b.id, fromId: b.fromId, toId: b.toId, terminal: b.props?.terminal,
  }));
  return { ...info, pages, shapes: rows.map(compactShape), bindings };
}
