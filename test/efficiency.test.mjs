import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { fixture } from './fixture.mjs';
import { selectionContext } from '../shared/selection.mjs';
import { schema } from '../server/document.mjs';

const boardId = 'default';
const notes = { type: 'notes', x: 20, y: 40, rows: [['Alpha', 'Beta']] };
const items = [notes];
const box = { type: 'box', x: 10, y: 20, w: 200, h: 100, text: 'Text' };

test('create-only draw is atomic and summary omits every generated ID', async t => {
  const { raw, call } = await fixture(t);
  const options = { boardId: 'new', expectedRevision: 0, summary: true };
  await assert.rejects(call('board_draw', { ...options, items: [box, { type: 'arrow', x: 2, y: 3, x2: 2, y2: 3 }] }));
  assert.equal((await call('board_list')).boards.length, 1);
  const result = await call('board_draw', { ...options, items: [notes, { type: 'arrow', x: 100, y: 50, x2: -4, y2: -5 }] });
  assert.equal(result.created, 3);
  assert.equal(result.revision, 1);
  assert.equal(result.shapeIds, undefined);
  assert.deepEqual(result.bounds, { x: -4, y: -5, w: 448, h: 245 });
  const retry = await raw('board_draw', { ...options, items });
  assert.ok(retry.isError);
  assert.equal(retry.structuredContent.error, 'REVISION_CONFLICT');
  assert.equal(retry.structuredContent.currentRevision, 1);
  assert.equal(retry.structuredContent.expectedRevision, 0);
  assert.equal((await call('board_history', { boardId: 'new' })).revisions.length, 1);
  assert.equal((await raw('board_draw', { ...options, items: [] })).structuredContent.error, 'INVALID_REQUEST');
});

test('selection context and scoped reads handle multiple panels, stale state and overflow', async t => {
  const { panels, raw, call, change, read } = await fixture(t);
  const { frameId } = await change('frame_create', { x: 0, y: 0, w: 600, h: 300, name: 'Review' });
  const { shapeIds, revision } = await change('board_draw', { frameId, items });
  const context = ids => selectionContext(ids, id => read().snapshot.store[id]);
  const panel = { ...context([shapeIds[0]]), boardId, panelId: 'A', revision, unsaved: false };
  panels.active = () => [panel, { ...panel, panelId: 'B', ...context([shapeIds[1]]) }];
  const [summary] = (await call('board_list')).panels;
  assert.equal(summary.selection[0].text, 'Alpha');
  assert.equal(summary.selection[0].frame, 'Review');
  const query = { boardId, scope: 'selection' };
  assert.equal((await raw('board_read', query)).structuredContent.error, 'PANEL_REQUIRED');
  const focused = await call('board_read', { ...query, panelId: 'B' });
  assert.deepEqual(focused.shapes.map(s => s.text), ['Beta']);
  assert.ok(JSON.stringify(focused).length < 1024);
  const ids = Array.from({ length: 501 }, (_, i) => 'shape:' + i);
  assert.equal(context(ids.slice(1)).selectedShapeIds.length, 500);
  const large = context(ids);
  assert.deepEqual(large.selectedShapeIds, []);
  assert.equal(large.selectionCount, 501);
  panels.active = () => [{ ...panel, ...large }];
  assert.equal((await raw('board_read', query)).structuredContent.error, 'SELECTION_OVERFLOW');
  panels.active = () => [{ ...panel, revision: 1 }];
  assert.equal((await raw('board_read', query)).structuredContent.error, 'STALE_PANEL');
  assert.deepEqual((await call('board_list')).panels[0].selectedShapeIds, []);
});

test('combined filters support nested frames, pagination, saved revisions and related bindings only', async t => {
  const { change, edit, call, read } = await fixture(t);
  const frame = { x: 0, y: 0, w: 700, h: 400, name: 'Review' };
  const { frameId } = await change('frame_create', frame);
  const child = await change('frame_create', { ...frame, parentFrameId: frameId });
  const { shapeIds: [a, b, link] } = await change('board_draw', { frameId: child.frameId,
    items: [notes, { type: 'arrow', x: 220, y: 60, x2: 240, y2: 60 }] });
  await change('board_draw', { items });
  edit(records => {
    records['binding:test'] = schema.types.binding.create({ id: 'binding:test', type: 'arrow', fromId: link, toId: a,
      props: { terminal: 'start', normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } });
  });
  const revision = read().revision;
  const query = { boardId, revision, pageId: 'page:page', frameId, type: 'note', search: 'A', limit: 1 };
  const first = await call('board_read', query);
  assert.equal(first.total, 2);
  assert.equal(first.bindings.length, 1);
  await change('board_edit', { changes: [{ shapeId: b, text: 'New' }] });
  const next = await call('board_read', { ...query, offset: first.nextOffset });
  assert.equal(next.shapes[0].text, 'Beta');
  assert.deepEqual(next.bindings, []);
  assert.equal(next.nextOffset, undefined);
  assert.equal((await call('board_read', { boardId, shapeIds: [b] })).shapes[0].text, 'New');
  assert.equal((await call('board_read', { boardId, search: 'REVIEW' })).total, 2);
});

test('all agent writes respect dirty panels, including after async measurements', async t => {
  const { panels, read, raw, change } = await fixture(t);
  const { shapeIds } = await change('board_draw', { items });
  const clean = { boardId, panelId: 'A', unsaved: false };
  const dirty = { ...clean, panelId: 'B', unsaved: true };
  panels.active = () => [clean, dirty];
  const before = read();
  const args = { boardId, expectedRevision: before.revision };
  for (const [tool, params] of Object.entries({
    board_diagram: { frame: 'Test', diagram: { steps: ['A'] } },
    board_draw: { items }, board_move: { shapeIds, dx: 1, dy: 2 }, board_update: { snapshot: {} },
    board_edit: { changes: [{ shapeId: shapeIds[0], text: 'Test' }] }, board_delete: { shapeIds },
    board_layout: { mode: 'grid', shapeIds }, frame_create: { name: 'Test', x: 0, y: 0, w: 500, h: 500 },
    frame_update: { frameId: 'shape:frame', w: 300 }, frame_remove: { frameId: 'shape:frame' },
    board_asset_put: { data: 'eA==' },
  })) {
    const reply = await raw(tool, { ...(tool === 'board_asset_put' ? { boardId } : args), ...params });
    assert.equal(reply.structuredContent.error, 'UNSAVED_CHANGES', tool);
    assert.ok(reply.structuredContent.action);
  }
  panels.active = () => [clean];
  panels.command = async () => {
    panels.active = () => [clean, dirty];
    return { value: Object.fromEntries(shapeIds.map(id => [id, { x: 0, y: 0, w: 200, h: 200 }])) };
  };
  const raced = await raw('frame_create', { ...args, name: 'Wrap', shapeIds });
  assert.equal(raced.structuredContent.error, 'UNSAVED_CHANGES');
  assert.deepEqual(read(), before);
});

test('snapshot validation rejects partial documents, malformed records and orphan bindings before saving', async t => {
  const { raw, read, call, change, store } = await fixture(t);
  const { shapeIds: [a, b] } = await change('board_draw', { items });
  const before = read();
  const bad = fn => { const copy = structuredClone(before.snapshot); fn(copy.store); return copy; };
  const compact = await call('board_read', { boardId, compact: true });
  for (const snapshot of [compact, { saved: true }, { store: {} },
    bad(r => r[a].props.richText.content = [null]),
    bad(r => r[a].props.richText.content[0].content = [null]),
    bad(r => r[a].props.richText.content[0].content = {}),
    bad(r => r[a].props.richText.content[0].content[0].marks = [null]),
    ...['shape:' + 'a'.repeat(260), 'shape:trailing ', 'shape:new\nline'].map(id => bad(r => {
      r[id] = { ...r[a], id };
      delete r[a];
    })),
    bad(r => r['page:two'] = { ...r['page:page'], id: 'page:two' }),
    bad(r => r[a] = { ...r[a], type: 'image', props: {
      w: 100, h: 100, playing: true, url: '', assetId: 'asset:missing', crop: null,
      flipX: false, flipY: false, altText: 'Image',
    } }),
    bad(r => delete r['page:page']), bad(r => r[a].props.color = 'bogus'),
    bad(r => r[a].parentId = a), bad(r => r[b].index = r[a].index),
    bad(r => r[a].id = b), bad(r => r['binding:orphan'] = { typeName: 'binding', id: 'binding:orphan' }),
    gzipSync(JSON.stringify(compact)).toString('base64')]) {
    const reply = await raw('board_update', { boardId, expectedRevision: before.revision, snapshot });
    assert.equal(reply.structuredContent.error, 'INVALID_SNAPSHOT');
    assert.deepEqual(read(), before);
  }
  const snapshot = { legacy: 'v2' };
  store.update('test', { boardId: 'old', expectedRevision: 0, snapshot });
  assert.deepEqual((await call('board_read', { boardId: 'old' })).snapshot, snapshot);
  await assert.rejects(call('board_draw', { boardId: 'old', expectedRevision: 1, items }), /tldraw/);
});

test('nested formatted labels remain searchable and older malformed labels do not break compact reads', async t => {
  const { call, change, read, edit } = await fixture(t);
  const { shapeIds: [a] } = await change('board_draw', { items });
  const { snapshot } = read();
  snapshot.store[a].props.richText.content = [{ type: 'bulletList', content: [
    { type: 'listItem', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'New', marks: [{ type: 'bold' }] }, { type: 'text', text: ' task' },
    ] }] },
  ] }];
  await change('board_update', { snapshot });
  assert.equal((await call('board_read', { boardId, search: 'new task' })).total, 1);
  edit(records => records[a].props.richText.content = [null]);
  assert.equal((await call('board_read', { boardId, compact: true })).shapes.length, 2);
  assert.equal((await call('board_read', { boardId, search: 'Beta' })).total, 1);
  await change('board_draw', { items: [box] });
  await change('board_delete', { shapeIds: [a] });
  assert.equal(read().snapshot.store[a], undefined);
});

test('drawing first uses the same default name as opening first', async t => {
  const { store } = await fixture(t);
  const { draw } = await import('../server/draw.mjs');
  draw(store, 'new', { expectedRevision: 0, items });
  assert.equal(store.read('new', boardId).name, 'Whiteboard');
  assert.equal(store.open('other', boardId).name, 'Whiteboard');
});
