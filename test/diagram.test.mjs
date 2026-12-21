import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw } from '../server/draw.mjs';
import { fixture } from './fixture.mjs';
import { validateReplacement } from '../server/document.mjs';

const request = { frame: 'Order', diagram: { steps: ['Open', 'Review', 'Save'], direction: 'right' } };
const frame = { name: 'Manual', x: 1, y: 2, w: 600, h: 200 };
const box = { type: 'box', x: 20, y: 20, w: 120, h: 92, key: 'a' };
const link = { type: 'connector', from: 'a', to: 'b' };
const sequence = { participants: ['Agent', 'Server'], workstreams: ['App', 'API'],
  phases: [{ name: 'Open', messages: [['Agent', 'Server', 'Fetch']], notes: [null, 'Validate'] }] };

function live(panels, onMeasure) {
  panels.active = () => [{ boardId: 'default', panelId: 'A', unsaved: false }];
  panels.command = async (thread, id, msg) => {
    assert.equal(id, 'A');
    assert.equal(msg.command, 'measureText');
    await onMeasure?.(msg);
    return { value: msg.requests.map(() => ({ w: 105, h: 28 })) };
  };
}

test('offline diagram creates exactly one revision, one frame and two bound edges', async t => {
  const { call, raw, store } = await fixture(t);
  const args = { ...request, boardId: 'chain', expectedRevision: 0 };
  const result = await call('board_diagram', args);
  assert.equal(result.revision, 1);
  assert.equal(result.created, 6);
  assert.equal(result.shapeIds, undefined);
  const before = store.read('test', args.boardId);
  validateReplacement(before.snapshot);
  const records = Object.values(before.snapshot.store);
  const children = records.filter(s => s.parentId === result.frameId);
  const cards = children.filter(s => s.type === 'geo');
  assert.equal(children.length, 5);
  assert.equal(cards.length, 3);
  assert.ok(cards.every((c, i) => !i || c.x > cards[i - 1].x + cards[i - 1].props.w));
  assert.equal(records.filter(s => s.typeName === 'binding').length, 4);
  assert.equal((await raw('board_diagram', args)).structuredContent.error, 'REVISION_CONFLICT');
  assert.deepEqual(store.read('test', args.boardId), before);
});

test('sequence skips null cells without shifting the color or position, then appends below frame', async t => {
  const { change, read, panels } = await fixture(t);
  live(panels);
  const result = await change('board_diagram', { frame: 'Plan', diagram: sequence });
  const first = read().snapshot.store;
  const notes = Object.values(first).filter(s => s.type === 'note');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].props.color, 'yellow');
  assert.equal(notes[0].x, 1160);
  const second = await change('board_diagram', request);
  assert.equal(second.bounds.y, result.bounds.h + 160);
  for (const [id, record] of Object.entries(first)) assert.deepEqual(read().snapshot.store[id], record);
  await change('board_draw', { items: [{ type: 'text', x: 0, y: 10, text: 'Unknown width' }] });
  panels.active = () => [];
  await assert.rejects(change('board_diagram', request), /both x and y/);
  live(panels);
  assert.equal((await change('board_diagram', { ...request, x: 4000, y: 12 })).bounds.x, 4000);
});

test('invalid sequences, rows, graphs and connectors leave no empty frame or partial items', async t => {
  const { change, read, panels } = await fixture(t);
  live(panels);
  const before = read();
  for (const diagram of [
    { ...sequence, participants: ['Agent', 'Agent'] },
    { ...sequence, participants: ['Agent', 'Other'] },
    { ...sequence, workstreams: ['App'] },
    { ...sequence, phases: [{ name: 'A', messages: [['Agent', 'Server', 'Hello', 1]] }] },
    { steps: ['A', 'B'], edges: [['A', 'B']] },
    { columns: [{}], rows: [['A', 'B']] },
    { steps: Array(251).fill('x') },
  ]) await assert.rejects(change('board_diagram', { frame: 'Bad', diagram }));
  for (const items of [[box, link], [box, box], [box, { ...link, to: 'a' }],
    [box, { ...box, key: 'b' }, link]]) await assert.rejects(change('board_draw', { frame, items }));
  assert.deepEqual(read(), before);
});

test('draft, stale revision or malformed panel response during measurement cannot commit', async t => {
  const { panels, raw, store, read } = await fixture(t);
  const before = read();
  const attempt = () => raw('board_diagram', { ...request, expectedRevision: 1 });
  live(panels, () => { panels.active = () => [{ boardId: 'default', unsaved: true }]; });
  assert.equal((await attempt()).structuredContent.error, 'UNSAVED_CHANGES');
  live(panels);
  panels.command = async () => ({ value: [{ w: -20, h: 10 }] });
  assert.ok((await attempt()).isError);
  assert.deepEqual(read(), before);
  live(panels, () => draw(store, 'test', { expectedRevision: 1, items: [box] }));
  assert.equal((await attempt()).structuredContent.error, 'REVISION_CONFLICT');
  assert.equal(read().revision, 2);
  assert.equal(Object.values(read().snapshot.store).filter(s => s.typeName === 'shape').length, 1);
});

test('500 shapes including the new frame are permitted, larger diagrams leave the board untouched', async t => {
  const { panels, change, read } = await fixture(t);
  live(panels);
  const diagram = { steps: Array(250).fill('Step') };
  assert.equal((await change('board_diagram', { frame: 'Steps', diagram })).created, 500);
  const before = read();
  validateReplacement(before.snapshot);
  await assert.rejects(change('board_diagram', {
    frame: 'Table', diagram: { columns: [{}], rows: Array(500).fill(['X']) },
  }), /500/);
  assert.deepEqual(read(), before);
});

test('forward connectors preserve the item order in the receipt and reference their own batch', async t => {
  const { change, read } = await fixture(t);
  const { shapeIds, frameId } = await change('board_draw', {
    frame, items: [link, box, { ...link, from: 'b', to: 'a', bend: -80 }, { ...box, key: 'b', x: 300 }],
  });
  const { snapshot } = read();
  validateReplacement(snapshot);
  assert.deepEqual(shapeIds.map(id => snapshot.store[id].type), ['arrow', 'geo', 'arrow', 'geo']);
  assert.ok(shapeIds.every(id => snapshot.store[id].parentId === frameId));
  await assert.rejects(change('board_draw', { items: [link] }), /box keys/);
});

test('invalid messages identify the field, mixed diagrams and busy panels give distinct guidance', async t => {
  const { panels, raw, read } = await fixture(t);
  const before = read();
  const attempt = async diagram => (await raw('board_diagram', {
    frame: 'Test', expectedRevision: 1, diagram,
  })).structuredContent;
  const invalid = await attempt({ ...sequence, phases: [
    { name: 'Send', messages: [['Agent', 'Server', 'Ping'], ['Server', 'Agent', 'Pong', 'yes']] },
  ] });
  assert.match(invalid.message, /phases\[0\]\.messages\[1\]\[3\].*boolean/);
  assert.match((await attempt({ ...sequence, steps: ['One'] })).message, /exactly one diagram format/);
  live(panels, () => { throw new Error('Panel busy. Finish editing or dragging first.'); });
  const busy = await attempt(request.diagram);
  assert.equal(busy.error, 'PANEL_BUSY');
  assert.match(busy.action, /editing or dragging/);
  assert.deepEqual(read(), before);
});

test('flow errors never leave partial shapes or frames, even on create-only calls', async t => {
  const { call, change, read, panels } = await fixture(t);
  live(panels);
  const before = read();
  const nodes = { a: 'A', b: 'B' };
  for (const diagram of [
    { nodes, edges: [['a', 'a']] }, { nodes, edges: [['a', 'unknown']] },
    { nodes, edges: [['a', 'b', true]] }, { nodes: {}, edges: [] },
    { nodes, edges: Array(498).fill(['a', 'b']) },
  ]) {
    await assert.rejects(change('board_diagram', { frame: 'Bad', diagram }));
    await assert.rejects(call('board_diagram', { boardId: 'absent', expectedRevision: 0, frame: 'Bad', diagram }));
  }
  assert.deepEqual(read(), before);
  assert.equal((await call('board_list')).boards.length, 1);
});

test('manual preflight detects clipping, frame overflow and stacked bound labels without saving', async t => {
  const { change, read, panels } = await fixture(t);
  live(panels);
  const before = read();
  const edge = { ...link, text: 'Go' };
  const result = await change('board_draw', { dryRun: true, frame, items: [
    { ...box, h: 32, text: 'A' }, { ...box, x: 500, key: 'b' }, edge, edge,
  ] });
  for (const warning of ['label-overlap', 'outside-frame', 'possible-text-clip']) {
    assert.ok(result.warnings.includes(warning));
    assert.ok(result.examples[warning].length);
  }
  assert.deepEqual(read(), before);
});

test('flow accepts disconnected components offline and keeps each native endpoint', async t => {
  const { change, read } = await fixture(t);
  const result = await change('board_diagram', { frame: 'Jobs', diagram: {
    nodes: { a: 'Queue', b: 'Run', c: 'Paused', d: 'Done' }, edges: [['a', 'b'], ['b', 'd'], ['b', 'a', 'Retry']],
  } });
  assert.equal(result.created, 8);
  const { snapshot } = read();
  validateReplacement(snapshot);
  assert.equal(Object.values(snapshot.store).filter(r => r.typeName === 'binding').length, 6);
});

test('create-only conflict takes precedence over panel measurement on the existing board', async t => {
  const { panels, raw, read } = await fixture(t);
  let measured = false;
  live(panels, () => { measured = true; });
  for (const [name, args] of [['board_draw', { items: [box], dryRun: true }], ['board_diagram', request]]) {
    const result = await raw(name, { expectedRevision: 0, ...args });
    assert.equal(result.structuredContent.error, 'REVISION_CONFLICT');
    assert.equal(result.structuredContent.currentRevision, read().revision);
  }
  assert.equal(measured, false);
});

test('preflight uses the visible shaft for bound labels and flags identical unlabelled paths', async t => {
  const { panels, change } = await fixture(t);
  live(panels);
  const cards = [
    { ...box, x: 40, y: 40, w: 640, h: 243, geo: 'diamond', text: 'Ready?' },
    { ...box, key: 'b', x: 260, y: 435, w: 200, h: 80, text: 'Ship' },
  ];
  const check = (...edges) => change('board_draw', { dryRun: true, items: [...cards, ...edges] });
  assert.deepEqual((await check({ ...link, text: 'Yes' })).warnings, []);
  assert.deepEqual((await check(link, link)).warnings, ['stacked-connectors']);
  assert.deepEqual((await check(link, { ...link, from: 'b', to: 'a' })).warnings, ['stacked-connectors']);
  assert.deepEqual((await check(link, { ...link, bend: 80 })).warnings, []);
});

test('manual sticky height contributes to the summary and spacing of each row', async t => {
  const { change } = await fixture(t);
  const { bounds } = await change('board_draw', {
    items: [{ type: 'notes', x: 5, y: 7, rows: [['A'], ['B']], height: 310 }], summary: true,
  });
  assert.deepEqual(bounds, { x: 5, y: 7, w: 200, h: 644 });
});

test('code frames append below the saved page, keep explicit origins and preserve local coordinates', async t => {
  const { change, read, panels } = await fixture(t);
  const frame = { name:'Types',w:3000,h:1900 };
  const items = [{type:'code',language:'typescript',code:'type Result = string',x:30,y:20}];
  const a = await change('board_draw',{frame,items});
  const b = await change('board_draw',{frame,items});
  const records = read().snapshot.store;
  assert.equal(records[a.frameId].y,0);
  assert.equal(records[b.frameId].y,2060);
  assert.equal(records[b.shapeIds[0]].y,20);
  assert.equal(records[b.shapeIds[0]].parentId,b.frameId);
  const explicit = await change('frame_create',{...frame,x:4000,y:18});
  assert.equal(explicit.y,18);
  const before = read();
  await assert.rejects(change('frame_create',{...frame,parentFrameId:b.frameId}),/Supply x/);
  await assert.rejects(change('board_draw',{frame:{...frame,x:12},items}),/both x and y/);
  assert.deepEqual(read(),before);
  await change('board_draw',{items:[{type:'text',x:10,y:4400,text:'Below'}]});
  await assert.rejects(change('board_draw',{frame,items}),/both x and y/);
  panels.active = () => [{boardId:'default',panelId:'A'}];
  panels.command = async (_thread,_panel,msg) => {
    assert.equal(msg.command,'pageBottom');
    return {value:4500};
  };
  const last = await change('board_draw',{frame,items});
  assert.equal(read().snapshot.store[last.frameId].y,4660);
});
