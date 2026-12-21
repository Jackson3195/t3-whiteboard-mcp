import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fixture } from './fixture.mjs';
import { schema } from '../server/document.mjs';

const rect = { x: 20, y: 40, w: 400, h: 300, name: 'Plan' };
const box = { type: 'box', x: 20, y: 10, w: 40, h: 40 };
const arrow = { type: 'arrow', x: 60, y: 30, x2: 240, y2: 30 };
const boardId = 'default';

test('drawing skill examples fit their frames and align notes with sequence phases', async t => {
  const { change, read } = await fixture(t);
  const guide = readFileSync(new URL('../skills/whiteboard-drawing/references/layouts.md', import.meta.url), 'utf8');
  const examples = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  const sizes = [{ w: 1760, h: 624 }, { w: 728, h: 504 }, { w: 640, h: 656 }];
  assert.equal(examples.length, sizes.length);
  for (const [i, items] of examples.entries()) {
    const { w, h } = sizes[i];
    const { frameId } = await change('frame_create', { ...rect, x: i * 2000, w, h });
    const { shapeIds } = await change('board_draw', { frameId, items });
    const records = read().snapshot.store;
    const shapes = shapeIds.map(id => records[id]);
    for (const { parentId, type, x, y, props } of shapes) {
      assert.equal(parentId, frameId);
      // Auto-sized text needs browser measurement. Check its origin here.
      const x2 = x + (props.end?.x ?? (type === 'note' ? 200 : props.w ?? 0));
      const y2 = y + (props.end?.y ?? (type === 'note' ? 200 : props.h ?? 0));
      assert.ok(Math.min(x, x2) >= 0 && Math.max(x, x2) <= w);
      assert.ok(Math.min(y, y2) >= 0 && Math.max(y, y2) <= h);
    }
    if (i === 2) {
      assert.equal(shapes[2].props.geo, 'diamond');
      const bindings = Object.values(records).filter(r => r.typeName === 'binding');
      assert.equal(bindings.length, 6);
      for (const [offset, [from, to]] of [[1, 2], [2, 3], [2, 4]].entries()) {
        const ends = bindings.filter(b => b.fromId === shapeIds[5 + offset]);
        assert.equal(ends.find(b => b.props.terminal === 'start')?.toId, shapeIds[from]);
        assert.equal(ends.find(b => b.props.terminal === 'end')?.toId, shapeIds[to]);
      }
    }
    if (items.every(item => item.type === 'notes')) {
      const columns = y => shapes.filter(s => s.y === y).map(s => [s.x, s.props.color]);
      const first = columns(40);
      assert.deepEqual(first, [[40, 'light-blue'], [264, 'yellow'], [488, 'green']]);
      assert.deepEqual(columns(264), [first[0], first[2]]);
    }
    if (items.some(item => item.type === 'sequence')) {
      const phases = shapes.filter(s => s.type === 'geo' && s.props.color === 'violet');
      const notes = shapes.filter(s => s.type === 'note');
      assert.equal(phases.length, 2);
      assert.deepEqual(notes.map(s => s.y + 100), phases.flatMap(s => Array(2).fill(s.y + s.props.h / 2)));
    }
  }
});

test('nested frame coordinates, duplicate names, clipping, locked ancestry and page resolution', async t => {
  const { call, read, change, edit } = await fixture(t);
  assert.deepEqual((await call('frame_list')).frames, []);
  const { frameId: parent } = await change('frame_create', rect);
  const { frameId, pageId } = await change('frame_create', { ...rect, parentFrameId: parent });
  const { shapeIds } = await change('board_draw', { frameId, items: [box, arrow] });
  const [child, line] = shapeIds;
  const { frames } = await call('frame_list');
  assert.equal(frames.length, 2);
  assert.deepEqual(frames.find(f => f.frameId === frameId).childIds, shapeIds);
  assert.equal(frames.find(f => f.frameId === frameId).pageId, pageId);
  assert.deepEqual(read().snapshot.store[line].props.end, { x: 180, y: 0 });
  await change('frame_update', { frameId, color: 'blue', w: 10, name: 'Changed' });
  const data = await call('board_read', { boardId, compact: true });
  const summary = data.shapes.find(s => s.id === frameId);
  assert.equal(summary.name, 'Changed');
  assert.equal(summary.color, 'blue');
  assert.equal(summary.w, 10);
  assert.equal(summary.rotation, 0);
  await change('board_move', { dx: -10, dy: 30, shapeIds: [child, parent, frameId] });
  assert.equal(read().snapshot.store[parent].x, 10);
  assert.equal(read().snapshot.store[child].x, 20);
  assert.equal(read().snapshot.store[frameId].y, 40);
  edit(records => {
    records[child].isLocked = true;
    records['page:two'] = schema.types.page.create({ id: 'page:two', name: 'Page 2', index: 'a2' });
  });
  await change('board_move', { dx: 3, dy: 3, shapeIds: [frameId] });
  assert.equal(read().snapshot.store[child].x, 20);
  assert.deepEqual((await call('frame_list', { pageId: 'page:two' })).frames, []);
  const before = read();
  await assert.rejects(change('frame_remove', { frameId }), /Locked/);
  await assert.rejects(change('board_draw', { items: [box], pageId: 'page:two', frameId }), /pageId/);
  await assert.rejects(change('frame_create', rect), /pageId/);
  await assert.rejects(change('frame_create', { ...rect, w: 0 }), /positive|greater|small/i);
  await assert.rejects(change('frame_create', { ...rect, shapeIds }), /shapeIds/);
  await assert.rejects(change('frame_create', { name: 'Mixed', shapeIds: [parent, frameId] }), /siblings/);
  await assert.rejects(change('frame_update', { frameId, expectedRevision: 1, h: 400 }), /conflict/);
  assert.deepEqual(read(), before);
  edit(records => { records[parent].isLocked = true; });
  await assert.rejects(change('board_move', { dx: 3, dy: 3, shapeIds: [line] }), /Locked/);
  await assert.rejects(change('board_draw', { frameId, items: [box] }), /Locked/);
  await assert.rejects(change('frame_update', { frameId, name: 'Locked' }), /Locked/);
  edit(records => { records[parent].parentId = frameId; });
  await assert.rejects(call('frame_list'), /cycle/);
});

test('unwrap preserves nested transforms and sibling order, including empty frames', async t => {
  const { read, change, edit } = await fixture(t);
  const { frameId: parentFrameId } = await change('frame_create', rect);
  const { frameId } = await change('frame_create', { ...rect, parentFrameId });
  const { frameId: higher } = await change('frame_create', { ...rect, parentFrameId });
  const { shapeIds: [child, line] } = await change('board_draw', { frameId, items: [box, arrow] });
  edit(records => {
    records[frameId].rotation = Math.PI / 2;
    records[child].rotation = 0.25;
    records[parentFrameId].rotation = 0.7;
  });
  await change('frame_remove', { frameId });
  const records = read().snapshot.store;
  assert.equal(records[frameId], undefined);
  assert.equal(records[child].parentId, parentFrameId);
  assert.ok(Math.abs(records[child].x - 10) < 1e-8);
  assert.equal(records[child].y, 60);
  assert.equal(records[child].rotation, Math.PI / 2 + 0.25);
  assert.ok(records[child].index < records[line].index && records[line].index < records[higher].index);
  assert.deepEqual((await change('frame_remove', { frameId: higher })).childIds, []);
});

test('measured wrap validates IDs, degenerate bounds and concurrent commits', async t => {
  const { change, read, panels, edit } = await fixture(t);
  const { shapeIds } = await change('board_draw', { items: [arrow] });
  const args = { name: 'Wrap', shapeIds, padding: 0 };
  const measure = panels.command;
  panels.command = () => ({ value: { wrong: { x: 0, y: 0, w: 100, h: 0 } } });
  await assert.rejects(change('frame_create', args), /measurements/);
  panels.command = async (...input) => {
    const value = await measure(...input);
    edit(records => { records[shapeIds[0]].x = 70; });
    return value;
  };
  await assert.rejects(change('frame_create', args), /conflict/);
  assert.equal(read().revision, 3);
  panels.command = measure;
  const saved = await change('frame_create', args);
  assert.equal(saved.h, 1);
  assert.equal(saved.x, 70);
  assert.equal(read().snapshot.store[shapeIds[0]].x, 0);
});

test('wrap and unwrap preserve internal arrow bindings and reject crossing or omitted bindings', async t => {
  const { read, change, edit } = await fixture(t);
  const { shapeIds } = await change('board_draw', { items: [box, { ...box, x: 240 }, arrow] });
  const [start, end, line] = shapeIds;
  function bind(records, terminal, toId) {
    const id = 'binding:' + terminal;
    records[id] = schema.types.binding.create({ id, type: 'arrow', fromId: line, toId,
      props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } });
  }
  edit(records => { bind(records, 'start', start); bind(records, 'end', end); });
  const before = read();
  const wrap = ids => change('frame_create', { name: 'Diagram', shapeIds: ids });
  await assert.rejects(wrap([start, end]), e => e.message.includes(line));
  await assert.rejects(wrap([start, line]), /boundary/);
  assert.deepEqual(read(), before);
  const { frameId } = await wrap(shapeIds);
  assert.equal(read().snapshot.store[line].parentId, frameId);
  await change('frame_remove', { frameId });
  for (const id of [...shapeIds, 'binding:start', 'binding:end']) {
    const old = before.snapshot.store[id], current = read().snapshot.store[id];
    assert.deepEqual(current, old.typeName === 'shape' ? { ...old, index: current.index } : old);
  }
  const empty = await change('frame_create', { ...rect, allowOverlap: true });
  edit(records => bind(records, 'start', empty.frameId));
  await assert.rejects(change('frame_remove', { frameId: empty.frameId }), /Detach/);
});
