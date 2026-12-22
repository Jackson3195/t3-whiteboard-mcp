import { schema } from '../server/document.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

function snapshotWithPage(name) {
  const doc = schema.types.document.create({ id: 'document:document' });
  const page = schema.types.page.create({ id: 'page:page', name, index: 'a1' });
  return { store: { [doc.id]: doc, [page.id]: page }, schema: schema.serialize() };
}

const connector = resolve('server/connector.mjs');
const board = { boardId: 'main' };

test('a missing or blank thread ID fails before connecting and leaves stdout clean', () => {
  for (const thread of [undefined, '  ']) {
    const run = spawnSync(process.execPath, [connector], {
      env: { T3CODE_THREAD_ID: thread }, encoding: 'utf8', timeout: 2000,
    });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /T3CODE_THREAD_ID/);
  }
});

test('isolated stdio sessions, durable snapshots, conditional saves and crash recovery', { timeout: 20000 }, async (t) => {
  const home = mkdtempSync('/tmp/whiteboard-mcp-');
  const root = join(home, '.t3-whiteboards');
  const socket = join(root, 'run/server.sock');
  const db = join(root, 'boards.sqlite');
  mkdirSync(join(root, 'run'), { recursive: true, mode: 0o700 });
  const clients = [];
  let server;
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    if (server?.exitCode === null && !server.signalCode) {
      server.stdio[3].end();
      await once(server, 'exit');
    }
    rmSync(home, { recursive: true, force: true });
  });

  async function start() {
    server = spawn(process.execPath, ['server/server.mjs', socket, '3'], {
      env: { ...process.env, HOME: home },
      stdio: ['ignore', 'ignore', 'inherit', 'pipe'],
    });
    assert.equal(String((await once(server.stdio[3], 'data'))[0]), 'R');
  }
  async function connect(thread) {
    const client = new Client({ name: 'test', version: '1' });
    clients.push(client);
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [connector],
      env: { HOME: home, T3CODE_THREAD_ID: thread },
    }));
    return client;
  }
  async function call(client, name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent;
  }
  const read = (client) => call(client, 'board_read', board);
  const save = (client, label, expectedRevision) => call(client, 'board_update', {
    ...board, name: 'Sketch', expectedRevision, snapshot: snapshotWithPage(label),
  });

  await start();
  const [left, right] = await Promise.all([connect('first'), connect('second')]);
  const { tools } = await left.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(),
    ['board_activity', 'board_asset_put', 'board_asset_read', 'board_delete', 'board_diagram', 'board_draw', 'board_edit', 'board_history', 'board_inspect', 'board_layout', 'board_list', 'board_move', 'board_open', 'board_open_inline', 'board_read', 'board_repair', 'board_update',
      'frame_create', 'frame_focus', 'frame_list', 'frame_remove', 'frame_update']);
  assert.equal(tools.find(tool => tool.name === 'board_open')._meta?.ui, undefined);
  assert.equal(tools.find(tool => tool.name === 'board_delete').annotations.destructiveHint, true);
  assert.equal(tools.find(tool => tool.name === 'board_edit').annotations.readOnlyHint, false);
  const uri = tools.find((tool) => tool.name === 'board_open_inline')._meta.ui.resourceUri;
  assert.equal(uri, 'ui://whiteboards/editor.html');
  const { contents: [resource] } = await left.readResource({ uri });
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app');
  assert.match(resource.text, /<!doctype html>/);
  assert.ok(Buffer.byteLength(resource.text) <= 5 * 1024 * 1024);
  assert.deepEqual(resource._meta.ui.csp.connectDomains, []);
  assert.deepEqual(await call(left, 'board_list'), { boards: [] });
  await assert.rejects(read(left), /not found/);
  await assert.rejects(call(left, 'board_read', { ...board, threadId: 'second' }), /threadId/);
  assert.equal(existsSync(db), false);
  assert.equal(existsSync(join(root, 'assets')), false);

  await Promise.all([save(left, 'red', 0), save(right, 'blue', 0)]);
  assert.equal(existsSync(db), true);
  assert.equal((await read(left)).snapshot.store['page:page'].name, 'red');
  assert.equal((await read(right)).snapshot.store['page:page'].name, 'blue');
  await assert.rejects(save(left, 'stale', 0), /Revision conflict/);
  const fork = await connect('fork');
  assert.deepEqual(await call(fork, 'board_list'), { boards: [] });

  const data = Buffer.from([0, 255, 129, 2]).toString('base64');
  const { assetId } = await call(left, 'board_asset_put', { ...board, data });
  await assert.rejects(call(right, 'board_asset_read', { ...board, assetId }), /not found/);
  const other = await connect('first');
  const race = await Promise.allSettled([save(left, 'green', 1), save(other, 'gold', 1)]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(race.find((r) => r.status === 'rejected').reason.message, /Revision conflict/);
  const winner = await read(left);
  assert.equal(winner.revision, 2);
  assert.equal(winner.name, 'Sketch');

  // Use the same origin and sanitized path after a real process crash.
  const { WebSocket } = await import('ws');
  const { target: launch } = await call(left, 'board_open', board);
  const [path, ticket] = launch.path.split('#');
  const host = '127.0.0.1:' + launch.port;
  async function openSocket(key) {
    const ws = new WebSocket('ws://' + host + '/live' + path, { origin: 'http://' + host });
    await once(ws, 'open');
    ws.send(key);
    const ready = JSON.parse((await once(ws, 'message', { signal: AbortSignal.timeout(3000) }))[0]);
    assert.equal(ready.ready, board.boardId);
    return { ws, resume: ready.resume };
  }
  const initialPanel = await openSocket(ticket);
  const disconnected = once(initialPanel.ws, 'close');
  server.kill('SIGKILL');
  await once(server, 'exit');
  await disconnected;
  unlinkSync(socket); // The Swift helper normally clears this under its lock.
  await start();
  const restored = await openSocket(initialPanel.resume);
  restored.ws.send(JSON.stringify({ id: 1, name: 'board_read', args: board }));
  const afterCrash = JSON.parse((await once(restored.ws, 'message'))[0]);
  assert.deepEqual(afterCrash.value, winner);
  restored.ws.close();
  assert.deepEqual(await read(left), winner);
  assert.equal((await read(right)).snapshot.store['page:page'].name, 'blue');
  assert.equal((await call(left, 'board_asset_read', { ...board, assetId })).data, data);
  await assert.rejects(save(other, 'stale', 1), /Revision conflict/);
  assert.deepEqual((await call(left, 'board_history', board)).revisions.map((r) => r.revision), [2, 1]);
  assert.equal((await call(left, 'board_read', { ...board, revision: 1 })).snapshot.store['page:page'].name, 'red');
  assert.equal((await call(right, 'board_history', board)).revisions.length, 1);
  assert.equal((await call(left, 'board_open', board)).revision, 2);

  const opened = await call(left, 'board_open');
  assert.match(opened.next, /preview_open\(\{target, reuseExistingTab:false, open:true\}\).*then always call preview_open\(\{tabId, open:true\}\)/);
  assert.equal(opened.target.kind, 'environment-port');
  assert.match(opened.target.path, /^\/board\/[a-f0-9]+#/);
  assert.equal(opened.boardId, 'default');
  assert.equal(opened.revision, 1);
  assert.deepEqual(await call(left, 'board_open_inline'), { boardId: 'default', name: 'Whiteboard', revision: 1 });
  const defaults = { boardId: 'default', expectedRevision: 1 };
  await assert.rejects(call(left, 'board_update', { ...defaults, snapshot: { session: {} } }), /document only/);
  const source = { boardId: 'frame-template' };
  await call(left, 'board_open', source);
  const create = expectedRevision => call(left, 'frame_create', {
    ...source, expectedRevision, allowOverlap: true, x: 10, y: 15, w: 100, h: 100, name: 'Example',
  });
  const { frameId: a } = await create(1);
  const { frameId: b } = await create(2);
  const { snapshot } = await call(left, 'board_read', source);
  assert.equal((await call(left, 'frame_list', source)).frames.length, 2);
  await assert.rejects(call(right, 'frame_list', source), /not found/);
  await assert.rejects(call(left, 'frame_focus', { ...source, frameId: a }), /live side panel/);
  await assert.rejects(call(left, 'frame_create', { ...source, expectedRevision: 3, name: 'Wrap', shapeIds: [b] }), /live side panel/);
  const packed = gzipSync(JSON.stringify(snapshot)).toString('base64');
  const hash = createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
  await call(left, 'board_update', { ...defaults, snapshot: packed, assets: [{ assetId: hash, data }] });
  assert.equal((await call(left, 'board_asset_read', { boardId: 'default', assetId: hash })).data, data);
  const move = { boardId: 'default', expectedRevision: 2, shapeIds: [b], dx: 4, dy: -6 };
  await call(left, 'board_move', move);
  await assert.rejects(call(left, 'board_move', move), /Revision conflict/);
  const { store } = (await call(left, 'board_read', { boardId: 'default' })).snapshot;
  assert.deepEqual(store[a], snapshot.store[a]);
  assert.deepEqual(store[b], { ...snapshot.store[b], x: 14, y: 9 });
  assert.deepEqual((await call(right, 'board_history', { boardId: 'default' })).revisions, []);

  const target = { boardId: 'drawing' };
  await call(left, 'board_open', target);
  const draw = (expectedRevision, items, options) => call(left, 'board_draw', {
    ...target, expectedRevision, items, ...options,
  });
  const title = { type: 'text', x: 0, y: -70, text: 'Tasks' };
  const sequence = { type: 'sequence', x: 0, y: 0, participants: ['App', 'API'],
    phases: [{ name: 'Load', messages: [
      { from: 'App', to: 'API', text: 'GET /tasks' },
      { from: 'API', to: 'App', text: 'Task list', reply: true },
    ] }] };
  const first = await draw(1, [title, sequence]);
  assert.equal(first.revision, 2);
  assert.equal(first.shapeIds.length, 8);
  const original = await call(left, 'board_read', target);
  const notes = { type: 'notes', x: 900, y: 76, rows: [['Build', 'Test'], ['Save', 'Reload']],
    colors: ['light-blue', 'yellow'] };
  const second = await draw(2, [notes, { type: 'box', x: 0, y: 400, w: 150, h: 72 },
    { type: 'arrow', x: 160, y: 436, x2: 300, y2: 436 }]);
  assert.equal(second.revision, 3);
  assert.equal(second.shapeIds.length, 6);
  const drawn = await call(left, 'board_read', target);
  for (const [id, record] of Object.entries(original.snapshot.store)) {
    assert.deepEqual(drawn.snapshot.store[id], record);
  }
  const compact = await call(left, 'board_read', { ...target, compact: true });
  assert.equal(compact.snapshot, undefined);
  assert.equal(compact.pages[0].id, first.pageId);
  assert.equal(compact.shapes.length, 14);
  assert.equal(compact.shapes.find(s => s.text === 'Reload').y, 300);
  assert.equal(compact.shapes.find(s => s.text === 'Task list').end.x, -360);
  assert.equal(drawn.snapshot.store[first.shapeIds.at(-1)].props.dash, 'dashed');
  await assert.rejects(draw(2, [title]), /Revision conflict/);
  await assert.rejects(draw(3, [title], { pageId: 'page:absent' }), /pageId/);
  await assert.rejects(draw(3, [title, { ...sequence, participants: ['App', 'Server'] }]), /participant/);
  await assert.rejects(draw(3, [title, { ...notes, rows: Array(50).fill(Array(10).fill('X')) }]), /500 shapes/);
  assert.deepEqual(await call(left, 'board_read', target), drawn);
  await assert.rejects(call(right, 'board_draw', { ...target, expectedRevision: 3, items: [title] }), /not found/);
  await assert.rejects(call(right, 'board_draw', { ...board, expectedRevision: 1, items: [title], frameId: a }), /Unknown shape/);
  const shapeId = first.shapeIds[0];
  const patch = { ...target, expectedRevision: 3, changes: [{ shapeId, text: 'Updated' }] };
  await assert.rejects(call(right, 'board_edit', patch), /not found/);
  await assert.rejects(call(right, 'board_delete', { ...target, expectedRevision: 3, shapeIds: [shapeId] }), /not found/);
  const updated = await call(left, 'board_edit', patch);
  const deleted = await call(left, 'board_delete', { ...target, expectedRevision: updated.revision, shapeIds: [shapeId] });
  assert.equal(deleted.revision, 5);
  assert.equal((await call(left, 'board_read', target)).snapshot.store[shapeId], undefined);
});

test('an interrupted save is reported once and never replayed', { timeout: 8000 }, async (t) => {
  const { listen } = await import('../server/server.mjs');
  const { session } = await import('../server/session.mjs');
  const { BoardStore } = await import('../server/store.mjs');
  const home = mkdtempSync('/tmp/whiteboard-loss-');
  const root = join(home, '.t3-whiteboards');
  mkdirSync(join(root, 'run'), { recursive: true, mode: 0o700 });
  const store = new BoardStore(root);
  let saves = 0;
  let connection = session(store);
  const stop = await listen(join(root, 'run/server.sock'), async (line) => {
    const result = await connection.handle(line);
    if (JSON.parse(line).params?.name === 'board_update' && ++saves === 1) {
      await connection.close();
      connection = session(store);
      throw new Error('Simulated socket loss after commit, before reply');
    }
    return result;
  });
  const client = new Client({ name: 'test', version: '1' });
  t.after(async () => {
    await client.close();
    await stop();
    await connection.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [connector],
    env: { HOME: home, T3CODE_THREAD_ID: 'loss' },
  }));
  await assert.rejects(client.callTool({
    name: 'board_update', arguments: { ...board, expectedRevision: 0, snapshot: snapshotWithPage('saved') },
  }), /may have committed/);
  const result = await client.callTool({ name: 'board_read', arguments: board });
  assert.equal(result.structuredContent.revision, 1);
  assert.equal(result.structuredContent.snapshot.store['page:page'].name, 'saved');
  assert.equal(saves, 1);
});
