import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { schema } from '../server/document.mjs';

const frame = { x: 400, y: 500, w: 900, h: 900, name: 'Layout' };
const box = (x, y, w = 100, h = 70) => ({ type: 'box', x, y, w, h, text: 'Step' });
const arrow = (x, y, x2, y2) => ({ type: 'arrow', x, y, x2, y2 });

test('layout preview and commit agree on mixed grid dimensions and frame padding', async t => {
  const { change, read } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds } = await change('board_draw', { frameId, items: [
    box(200, 10), box(90, 5, 180), { type: 'notes', x: 0, y: 100, rows: [['Review']] },
  ] });
  const before = read();
  const args = { frameId, mode: 'grid', columns: 2, gap: 30, padding: 20 };
  const dry = await change('board_layout', { ...args, dryRun: true });
  assert.deepEqual(read(), before);
  assert.equal(dry.measurement, 'saved');
  assert.deepEqual(dry.bounds, { x: 20, y: 20, w: 410, h: 300 });
  const saved = await change('board_layout', args);
  assert.equal(saved.revision, before.revision + 1);
  assert.deepEqual(saved.bounds, dry.bounds);
  const records = read().snapshot.store;
  assert.deepEqual(shapeIds.map(id => [records[id].x, records[id].y]), [[70, 20], [250, 20], [20, 120]]);
  assert.equal(records[frameId].props.w, 450);
  assert.equal(records[frameId].props.h, 340);
  assert.equal(records[frameId].x, frame.x);
  for (const id of shapeIds) assert.deepEqual(records[id].props, before.snapshot.store[id].props);
  await change('board_layout', args);
  assert.deepEqual(read().snapshot.store, records);
});

test('explicit order and parent coordinates, without moving unselected shapes or resizing a partial frame', async t => {
  const { read, change } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds: [a, b, c] } = await change('board_draw', { frameId, items: [box(40, 30), box(10, 60), box(300, 300)] });
  const before = read().snapshot.store;
  const shapeIds = [b, a];
  await change('board_layout', { shapeIds, mode: 'column', gap: 12 });
  const column = read().snapshot.store;
  assert.deepEqual([column[b].x, column[b].y, column[a].x, column[a].y], [10, 30, 10, 112]);
  await change('board_layout', { shapeIds, mode: 'row', gap: 16 });
  const row = read().snapshot.store;
  assert.deepEqual([row[b].x, row[b].y, row[a].x, row[a].y], [10, 30, 126, 30]);
  assert.deepEqual(row[c], before[c]);
  assert.deepEqual(row[frameId], before[frameId]);
});

test('flow ranks branches by direction, routes loose arrows and preserves bound endpoints', async t => {
  const { change, read, edit } = await fixture(t);
  const { shapeIds } = await change('board_draw', { items: [
    box(320, 200), box(0, 100), box(320, 0), arrow(108, 135, 310, 235), arrow(108, 135, 310, 35),
  ] });
  const [a, root, b, loose, bound] = shapeIds;
  edit(records => {
    for (const [terminal, toId] of [['start', root], ['end', b]]) {
      const id = 'binding:' + terminal;
      records[id] = schema.types.binding.create({ id, type: 'arrow', fromId: bound, toId,
        props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } });
    }
  });
  const before = read().snapshot.store;
  await change('board_layout', { shapeIds, mode: 'flow-right' });
  const row = read().snapshot.store;
  assert.equal(row[root].x, 0);
  assert.equal(row[a].x, row[b].x);
  assert.ok(row[a].x > row[root].x + 100);
  assert.ok(row[loose].x > 100 && row[loose].x + row[loose].props.end.x < row[a].x);
  assert.deepEqual(row[bound], before[bound]);
  await change('board_layout', { shapeIds, mode: 'flow-down' });
  const down = read().snapshot.store;
  assert.equal(down[a].y, down[b].y);
  assert.ok(down[a].y > down[root].y + 70);
  for (const id of ['binding:start', 'binding:end']) assert.deepEqual(down[id], before[id]);
});

test('invalid or unsafe layouts, racing saves and incomplete panel measurements do not commit', async t => {
  const { change, read, edit, panels } = await fixture(t);
  const { frameId } = await change('frame_create', frame);
  const { shapeIds } = await change('board_draw', { frameId, items: [
    box(0, 0), box(300, 0), arrow(102, 25, 295, 25), arrow(295, 45, 102, 45),
  ] });
  const [a, b, link] = shapeIds;
  const layout = extra => change('board_layout', { mode: 'grid', ...extra });
  const before = read();
  for (const invalid of [{}, { frameId, shapeIds }, { shapeIds: [a, a] }, { shapeIds: [frameId, a] },
    { shapeIds: [a, link] }, { frameId, columns: 0 },
    { frameId, expectedRevision: 1 }, { shapeIds, padding: 40 }]) await assert.rejects(layout(invalid));
  const cycle = await layout({ frameId, mode: 'flow-down', dryRun: true });
  assert.equal(cycle.updates.filter(u => u.type === 'arrow').length, 2);
  assert.deepEqual(read(), before);
  panels.active = () => [{ boardId: 'default', unsaved: true }];
  await assert.rejects(layout({ frameId }), /unsaved/);
  panels.active = () => [{ boardId: 'default', unsaved: false }];
  const measure = panels.command;
  panels.command = () => ({ value: {} });
  await assert.rejects(layout({ frameId }), /measurements/);
  assert.deepEqual(read(), before);
  panels.command = async (...args) => {
    const result = await measure(...args);
    edit(records => { records[b].isLocked = true; });
    return result;
  };
  await assert.rejects(layout({ frameId }), /conflict/);
  await assert.rejects(layout({ frameId }), /Locked/);
  assert.equal(read().revision, before.revision + 1);
});

for (const mode of ['flow-right', 'flow-down']) {
  test(mode + ' separates parallel arrows, clears a skipped card and fits the frame on repeat', async t => {
    const { change, read, edit, call } = await fixture(t);
    const { frameId } = await change('frame_create', frame);
    const { shapeIds: [a, b, c, first, second, next, skip, other] } = await change('board_draw', { frameId, items: [
      box(0, 0), box(300, 0, 170, 210), box(600, 0),
      arrow(108, 35, 292, 35), arrow(108, 35, 292, 35), arrow(478, 35, 592, 35),
      { ...arrow(108, 35, 592, 35), text: 'Bypass', dashed: true }, arrow(108, 35, 592, 35),
    ] });
    edit(records => { records[skip].meta = { owner: 'test' }; });
    const before = read();
    const args = { mode, frameId, padding: 16 };
    const dry = await change('board_layout', { ...args, dryRun: true });
    assert.deepEqual(read(), before);
    const result = await change('board_layout', args);
    const records = read().snapshot.store;
    assert.deepEqual(result.bounds, dry.bounds);
    for (const { id, props, ...fields } of dry.updates) {
      assert.deepEqual(records[id], { ...before.snapshot.store[id], ...fields,
        props: { ...before.snapshot.store[id].props, ...props } });
    }
    const axis = mode === 'flow-right' ? 'y' : 'x';
    const size = axis === 'y' ? 'h' : 'w';
    assert.ok(Math.abs(records[first][axis] - records[second][axis]) >= 32);
    for (const id of [first, second, next]) assert.equal(records[id].props.bend, 0);
    assert.ok(records[skip].props.bend * records[other].props.bend < 0);
    for (const id of [skip, other]) {
      const arrow = records[id];
      const mid = arrow[axis] + (axis === 'y' ? 1 : -1) * arrow.props.bend;
      assert.ok(mid < records[b][axis] - 12 || mid > records[b][axis] + records[b].props[size] + 12);
      assert.ok(mid >= 16 && mid <= records[frameId].props[size] - 16);
    }
    assert.equal(records[skip].meta.owner, 'test');
    assert.equal(records[skip].props.dash, 'dashed');
    assert.deepEqual(records[skip].props.richText, before.snapshot.store[skip].props.richText);
    const compact = await call('board_read', { boardId: 'default', compact: true });
    assert.equal(compact.shapes.find(s => s.id === skip).bend, records[skip].props.bend);
    await change('board_layout', args);
    assert.deepEqual(read().snapshot.store, records);
    // A direct route becomes available when only the outside nodes are selected.
    await change('board_layout', { mode, shapeIds: [a, c, skip] });
    assert.equal(read().snapshot.store[skip].props.bend, 0);
  });
}

test('opposite arrows in a row use separate paths and preserve custom curves', async t => {
  const { change, read, edit } = await fixture(t);
  const { shapeIds } = await change('board_draw', { items: [
    box(0, 0), box(300, 0), arrow(108, 35, 292, 35), arrow(292, 35, 108, 35),
  ] });
  const [, , forward, back] = shapeIds;
  const layout = () => change('board_layout', { mode: 'row', shapeIds });
  await layout();
  const records = read().snapshot.store;
  assert.ok(records[forward].props.end.x > 0 && records[back].props.end.x < 0);
  assert.notEqual(records[forward].y, records[back].y);
  await layout();
  assert.deepEqual(read().snapshot.store, records);
  edit(records => { records[forward].props.bend = 60; });
  const before = read();
  await assert.rejects(layout(), /straight/);
  assert.deepEqual(read(), before);
});

test('steep branches use the open gap between layers and remain routable', async t => {
  const { change, read } = await fixture(t);
  const items = [box(0, 0, 300, 60)];
  for (let i = 0; i < 7; i++) {
    items.push(box(500, i * 300, 300, 180), arrow(308, 30, 492, i * 300 + 90));
  }
  const { shapeIds } = await change('board_draw', { items });
  const args = { shapeIds, mode: 'flow-right' };
  await change('board_layout', args);
  const saved = read().snapshot.store;
  const cards = shapeIds.map(id => saved[id]).filter(s => s.type === 'geo');
  for (const id of shapeIds) {
    const link = saved[id];
    if (link.type !== 'arrow') continue;
    assert.equal(link.props.bend, 0);
    for (let i = 0; i <= 100; i++) {
      const x = link.x + link.props.end.x * i / 100, y = link.y + link.props.end.y * i / 100;
      assert.ok(cards.every(c => x < c.x || x > c.x + c.props.w || y < c.y || y > c.y + c.props.h));
    }
  }
  await change('board_layout', args);
  assert.deepEqual(read().snapshot.store, saved);
});

test('space-frames preserves columns, manually larger gaps and child coordinates', async t => {
  const { change, read, edit } = await fixture(t);
  const add = async (x,y) => (await change('frame_create', { name:'Code', x,y,w:300,h:200 })).frameId;
  const a = await add(12,0), b = await add(0,210), c = await add(10,420);
  const side = await add(320,210), far = await add(0,1400);
  await change('board_draw',{ frameId:b, items:[box(20,30)] });
  const previous = read();
  const args = { shapeIds:[c,b,side,far,a], mode:'space-frames' };
  const dry = await change('board_layout',{...args,dryRun:true});
  assert.deepEqual(dry.updates, [{id:b,type:'frame',y:360},{id:c,type:'frame',y:720}]);
  assert.deepEqual(read(),previous);
  const result = await change('board_layout',args);
  assert.equal(result.revision,previous.revision+1);
  const expected = previous.snapshot.store;
  expected[b].y = 360;
  expected[c].y = 720;
  assert.deepEqual(read().snapshot.store,expected);
  assert((await change('board_layout',args)).unchanged);
  edit(records => {records[c].isLocked = true;});
  const locked = read();
  await assert.rejects(change('board_layout',{...args,gap:220}),/locked/i);
  assert.deepEqual(read(),locked);
});

test('default vertical spacing reserves title room without changing horizontal or explicit gaps', async t => {
  const { change, read } = await fixture(t);
  const shapeIds = [];
  for (let i=0; i<4; i++) shapeIds.push((await change('frame_create',{ name:'Page',w:300,h:200 })).frameId);
  const coordinates = () => shapeIds.map(id => {
    const {x,y}=read().snapshot.store[id];
    return [x,y];
  });
  assert.deepEqual(coordinates(),[[0,0],[0,360],[0,720],[0,1080]]);
  await change('board_layout',{shapeIds,mode:'grid',columns:2});
  assert.deepEqual(coordinates(),[[0,0],[332,0],[0,360],[332,360]]);
  await change('board_layout',{shapeIds,mode:'column',gap:12});
  assert.deepEqual(coordinates(),[[0,0],[0,212],[0,424],[0,636]]);
  await change('board_layout',{shapeIds,mode:'column'});
  assert.deepEqual(coordinates(),[[0,0],[0,360],[0,720],[0,1080]]);
});
