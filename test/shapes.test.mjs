import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schema } from '../server/document.mjs';
import { fixture } from './fixture.mjs';

const boardId = 'default';
const box = { type: 'box', x: 40, y: 45, w: 140, h: 80, text: 'Client' };
const line = { type: 'arrow', x: 180, y: 85, x2: 320, y2: 85 };
const frame = { name: 'Plan', x: 100, y: 200, w: 800, h: 500 };
const note = { type: 'notes', x: 330, y: 10, rows: [['Not started']] };

test('edit applies one revision, preserving identity, frame, metadata and saved history', async t => {
  const { read, change, call, edit } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds } = await change('board_draw', { frameId,
    items: [box, line, note, { type: 'text', x: 10, y: 250, text: 'First' }] });
  const [client, arrow, sticky, title] = shapeIds;
  edit(records => {
    records[client].meta = { owner: 'abc' };
    records[arrow].rotation = Math.PI / 2;
    records[sticky].props.textLastEditedBy = 'user:someone';
  });
  const before = read();
  const changes = [
    { shapeId: client, text: 'App', w: 180, h: 96 },
    { shapeId: arrow, text: 'Reply', dashed: true, x1: 180, y1: 95, x2: 180, y2: 245 },
    { shapeId: sticky, text: 'Done\nVerified', color: 'green' },
    { shapeId: title, text: 'Release', size: 'xl' },
  ];
  const result = await change('board_edit', { changes });
  assert.deepEqual(result, { boardId, revision: before.revision + 1, shapeIds });
  const after = read().snapshot.store;
  for (const id of shapeIds) {
    assert.deepEqual(after[id], { ...before.snapshot.store[id], props: after[id].props });
    assert.equal(after[id].parentId, frameId);
  }
  assert.deepEqual(after[frameId], before.snapshot.store[frameId]);
  assert.equal(after[client].props.w, 180);
  assert.equal(after[client].props.h, 96);
  assert.equal(after[sticky].props.color, 'green');
  assert.equal(after[sticky].props.textLastEditedBy, null);
  assert.equal(after[title].props.size, 'xl');
  assert.equal(after[arrow].props.dash, 'dashed');
  assert.ok(Math.abs(after[arrow].props.end.y) < 1e-9);
  assert.equal(after[arrow].props.end.x, 160);
  assert.equal(after[arrow].props.start.x, 10);
  const { shapes } = await call('board_read', { boardId, compact: true });
  assert.deepEqual(shapeIds.map(id => shapes.find(s => s.id === id).text), changes.map(c => c.text));
  assert.deepEqual(await call('board_read', { boardId, revision: before.revision }), before);
});

test('invalid batches, stale revisions, locks and unsaved edits cannot partially commit', async t => {
  const { read, change, edit, panels } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds: [a, b, c] } = await change('board_draw', { items: [box, line, note] });
  const { shapeIds: [child] } = await change('board_draw', { frameId, items: [box] });
  edit(records => { records[frameId].isLocked = true; });
  const before = read();
  const first = { shapeId: a, text: 'Modified' };
  for (const patch of [
    first, { shapeId: b }, { shapeId: c, w: 10 }, { shapeId: c, x2: 12, y2: 13 },
    { shapeId: b, x2: 10 }, { shapeId: b, x2: 180, y2: 85 }, { shapeId: b, parentId: a },
    { shapeId: b, color: 'invalid' }, { shapeId: child, text: 'x' }, { shapeId: 'shape:unknown', text: 'x' },
  ]) await assert.rejects(change('board_edit', { changes: [first, patch] }));
  for (const shapeIds of [[], [a, a], [a, child], [a, frameId, child], [a, 'shape:unknown']]) {
    await assert.rejects(change('board_delete', { shapeIds }));
  }
  for (const [name, args] of [['board_edit', { changes: [first] }], ['board_delete', { shapeIds: [a] }]]) {
    panels.active = () => [{ boardId: 'other', unsaved: true }];
    await assert.rejects(change(name, { ...args, expectedRevision: 1 }), /conflict/);
    panels.active = () => [{ boardId, unsaved: true }];
    await assert.rejects(change(name, args), /unsaved/);
  }
  assert.deepEqual(read(), before);
});

test('bound labels are editable, deleting an arrow removes its bindings without deleting either target', async t => {
  const { read, change, edit, call } = await fixture(t);
  const { shapeIds: [a, b, arrow] } = await change('board_draw', { items: [box, note, line] });
  edit(records => {
    for (const [terminal, toId] of [['start', a], ['end', b]]) {
      const id = 'binding:' + terminal;
      records[id] = schema.types.binding.create({ id, type: 'arrow', fromId: arrow, toId,
        props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } });
    }
  });
  const before = read();
  await assert.rejects(change('board_edit', { changes: [{ shapeId: arrow, x2: 32, y2: 46 }] }), /bound end/);
  await assert.rejects(change('board_delete', { shapeIds: [b] }), /Detach/);
  assert.deepEqual(read(), before);
  await change('board_edit', { changes: [{ shapeId: arrow, text: 'Ready' }, { shapeId: a, w: 100 }] });
  const { bindings } = await call('board_read', { boardId, compact: true });
  assert.deepEqual(bindings.map(b => b.toId), [a, b]);
  const prior = read();
  for (const { id } of bindings) assert.deepEqual(prior.snapshot.store[id], before.snapshot.store[id]);
  const deleted = await change('board_delete', { shapeIds: [arrow] });
  assert.deepEqual(deleted.bindingIds, bindings.map(b => b.id));
  assert.deepEqual(deleted.shapeIds, [arrow]);
  const after = read().snapshot.store;
  for (const id of [arrow, ...deleted.bindingIds]) assert.equal(after[id], undefined);
  for (const id of [a, b]) assert.deepEqual(after[id], prior.snapshot.store[id]);
  assert.deepEqual(await call('board_read', { boardId, revision: prior.revision }), prior);
});

test('deletion requires explicit descendants and keeps surviving groups valid', async t => {
  const { read, change, edit } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds: [a, b, c] } = await change('board_draw', { frameId, items: [box, line, note] });
  const group = 'shape:group';
  edit(records => {
    records[group] = schema.types.shape.create({ id: group, type: 'group', parentId: frameId, index: 'a1', props: {} });
    for (const id of [a, b, c]) records[id].parentId = group;
  });
  const remove = shapeIds => change('board_delete', { shapeIds });
  await remove([a]);
  const before = read();
  await assert.rejects(remove([frameId]), /unselected/);
  await assert.rejects(remove([frameId, group, b]), /unselected/);
  await assert.rejects(remove([b]), /Ungroup/);
  assert.deepEqual(read(), before);
  await remove([frameId, group, b, c]);
  assert.equal(Object.values(read().snapshot.store).filter(r => r.typeName === 'shape').length, 0);
});
