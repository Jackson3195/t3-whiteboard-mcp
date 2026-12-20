import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { connections } from '../server/client.mjs';
import { listen } from '../server/server.mjs';

function endpoint(t) {
  const directory = mkdtempSync('/tmp/whiteboards-');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'server.sock');
}

test('client waits briefly but cannot launch a server', async (t) => {
  const path = endpoint(t);
  await assert.rejects(connections({ path, timeout: 80 }).next(), /unavailable/);
  assert.equal(existsSync(path), false);

  const client = connections({ path });
  const connecting = client.next();
  await delay(20);
  const stop = await listen(path);
  t.after(stop);
  const { value: socket } = await connecting;
  assert.equal(statSync(path).mode & 0o777, 0o600);
  socket.write('pi');
  socket.write('ng\n');
  const [data] = await once(socket, 'data');
  assert.equal(data.toString(), `pong ${process.pid}\n`);
  await client.return();
});

test('shutdown drains admitted work and drops queued writes and idle clients', { timeout: 2000 }, async (t) => {
  const path = endpoint(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const calls = [];
  const stop = await listen(path, async (line) => {
    calls.push(line);
    started.resolve();
    await finish.promise;
    return 'committed';
  });
  const idle = createConnection({ path, allowHalfOpen: true });
  t.after(() => idle.destroy());
  await once(idle, 'connect');
  const client = createConnection(path);
  t.after(() => client.destroy());
  const reply = once(client, 'data');
  client.write('save\nsecond\n');
  await started.promise;
  const stopped = stop();
  assert.equal(stop(), stopped);
  assert.equal(existsSync(path), false);
  finish.resolve();
  assert.equal(String((await reply)[0]), 'committed\n');
  await stopped;
  assert.deepEqual(calls, ['save']);
});

test('a disconnected client does not cancel its pending operation', { timeout: 2000 }, async (t) => {
  const path = endpoint(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let committed = false;
  const stop = await listen(path, async () => {
    started.resolve();
    await finish.promise;
    committed = true;
  });
  const client = createConnection(path);
  client.write('save\n');
  await started.promise;
  client.destroy();
  await once(client, 'close');
  await delay(20);
  const stopped = stop().then(() => assert.ok(committed));
  setTimeout(finish.resolve, 50);
  await stopped;
});

test('side panel rejects foreign origins, ticket replay and client thread overrides', async t => {
  const { WebSocket } = await import('ws');
  const { startPanels } = await import('../server/panel.mjs');
  const { BoardStore } = await import('../server/store.mjs');
  const root = mkdtempSync('/tmp/whiteboards-panel-');
  const store = new BoardStore(root);
  const panels = await startPanels(store);
  t.after(async () => {
    await panels.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  store.open('left', 'default', 'Mine');
  store.open('right', 'default', 'Other');
  const { target } = panels.open('left', 'default');
  const host = '127.0.0.1:' + target.port;
  const url = 'ws://' + host + '/live' + target.path.split('#')[0];
  const ticket = target.path.split('#')[1];
  const foreign = new WebSocket(url, { origin: 'https://example.com' });
  await assert.rejects(once(foreign, 'open'));
  async function connect(key) {
    const ws = new WebSocket(url, { origin: 'http://' + host });
    await once(ws, 'open');
    ws.send(key);
    return ws;
  }
  const ws = await connect(ticket);
  const ready = JSON.parse((await once(ws, 'message'))[0]);
  assert.equal(ready.ready, 'default');
  const replay = await connect(ticket);
  assert.equal((await once(replay, 'close'))[0], 4401);
  const send = async (id, name, args) => {
    ws.send(JSON.stringify({ id, name, args }));
    return JSON.parse((await once(ws, 'message'))[0]);
  };
  assert.deepEqual((await send(1, 'board_list', {})).value.boards.map(b => b.name), ['Mine']);
  assert.match((await send(2, 'board_list', { threadId: 'right' })).error, /threadId/);
  ws.send(JSON.stringify({ id: 3, name: 'board_draw', args: {} }));
  assert.equal((await once(ws, 'close'))[0], 4400);
});

test('panel commands isolate shared tickets, match replies and cancel pending operations', async t => {
  const { WebSocket } = await import('ws');
  const { startPanels } = await import('../server/panel.mjs');
  const panels = await startPanels({}, { commandTimeout: 300 });
  let stopped = false;
  t.after(() => { if (!stopped) return panels.close(); });
  const { target } = panels.open('left', 'default');
  const host = '127.0.0.1:' + target.port;
  async function connect(ticket) {
    const ws = new WebSocket('ws://' + host + '/live' + target.path.split('#')[0], { origin: 'http://' + host });
    await once(ws, 'open');
    ws.send(ticket);
    const ready = JSON.parse((await once(ws, 'message'))[0]);
    ws.send(JSON.stringify({ context: { boardId: 'default', revision: 1, unsaved: false, selectedShapeIds: [] } }));
    ws.ping();
    await once(ws, 'pong');
    return { ws, ...ready };
  }
  const a = await connect(target.path.split('#')[1]);
  const b = await connect(a.resume);
  const [left, right] = panels.active('left');
  assert.notEqual(left.panelId, right.panelId);
  const request = { command: 'focus', boardId: 'default', revision: 2, frameId: 'shape:frame' };
  await assert.rejects(panels.command('right', left.panelId, request), /live side panel/);
  await assert.rejects(panels.command('left', undefined, request), /Multiple/);
  const send = () => panels.command('left', left.panelId, request);
  const reply = send();
  const msg = JSON.parse((await once(a.ws, 'message'))[0]);
  b.ws.send(JSON.stringify({ ...msg, error: 'wrong tab' }));
  a.ws.send(JSON.stringify({ ...msg, requestId: 'wrong', error: 'wrong id' }));
  a.ws.send(JSON.stringify(msg));
  assert.equal((await reply).panelId, left.panelId);
  a.ws.send(JSON.stringify(msg));
  const mismatched = send();
  const stale = JSON.parse((await once(a.ws, 'message'))[0]);
  a.ws.send(JSON.stringify({ ...stale, boardId: 'other' }));
  await assert.rejects(mismatched, /mismatched/);
  await assert.rejects(send(), /timed out/);
  const disconnected = assert.rejects(send(), /disconnected/);
  a.ws.close();
  await disconnected;
  const aborted = assert.rejects(panels.command('left', right.panelId, request), /disconnected/);
  await panels.close();
  stopped = true;
  await aborted;
});

test('durable sessions are scoped to one path and thread, expire and never persist launch secrets', async t => {
  const { panelSessions } = await import('../server/panel-sessions.mjs');
  const { readFileSync } = await import('node:fs');
  const directory = mkdtempSync('/tmp/panel-grants-');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const first = panelSessions(directory);
  const [path, ticket] = first.issue('one', 'a').split('#');
  const [otherPath, unused] = first.issue('two', 'b').split('#');
  assert.equal(first.authenticate(otherPath, ticket), undefined);
  const { resume } = first.authenticate(path, ticket);
  assert.notEqual(resume, ticket);
  assert.equal(first.authenticate(path, ticket), undefined);
  first.close();
  const bytes = readFileSync(join(directory, 'panel-sessions.sqlite'));
  for (const value of [ticket, unused, resume]) assert.ok(!bytes.includes(value));

  const second = panelSessions(directory);
  t.after(() => second.close());
  assert.equal(second.authenticate(otherPath, unused), undefined);
  assert.equal(second.authenticate(otherPath, resume), undefined);
  assert.equal(second.authenticate(path, ticket), undefined);
  const day = 86400000;
  t.mock.timers.tick(29 * day);
  assert.deepEqual(second.authenticate(path, resume), { thread: 'one', boardId: 'a', path, resume });
  t.mock.timers.tick(2 * day);
  assert.ok(second.authenticate(path, resume));
  t.mock.timers.tick(30 * day);
  assert.equal(second.authenticate(path, resume), undefined);
  const [late, stale] = second.issue('one', 'a').split('#');
  t.mock.timers.tick(120000);
  assert.equal(second.authenticate(late, stale), undefined);
});

test('panel service uses a new port if another application occupies the saved one', async t => {
  const { startPanels } = await import('../server/panel.mjs');
  const { createServer } = await import('node:net');
  const root = mkdtempSync('/tmp/panel-ports-');
  const first = await startPanels({ root });
  const { port } = first.open('thread', 'board').target;
  await first.close();
  const occupied = createServer();
  occupied.listen(port, '127.0.0.1');
  await once(occupied, 'listening');
  try {
    const fallback = await startPanels({ root });
    const next = fallback.open('thread', 'board').target.port;
    await fallback.close();
    assert.notEqual(next, port);
    const restarted = await startPanels({ root });
    assert.equal(restarted.open('thread', 'board').target.port, next);
    await restarted.close();
  } finally {
    occupied.close();
    rmSync(root, { recursive: true, force: true });
  }
});
