import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { connections } from '../server/client.mjs';

const helper = resolve('.build/whiteboard-helper');
const server = resolve('server/server.mjs');

async function until(check, timeout = 4000) {
  const end = performance.now() + timeout;
  while (!check()) {
    if (performance.now() >= end) assert.fail(`Timed out waiting for ${check}`);
    await delay(25);
  }
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

async function ping(socket) {
  socket.write('ping\n');
  const [data] = await once(socket, 'data');
  assert.match(String(data), /^pong \d+\n$/);
  return Number(String(data).split(' ')[1]);
}

function sandbox(t) {
  const root = mkdtempSync('/tmp/whiteboards-');
  const bundle = 'local.whiteboards.test-' + process.pid;
  const path = join(root, 'server.sock');
  const children = new Set();
  function start(executable, args) {
    const child = spawn(executable, args);
    children.add(child);
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('exit', () => children.delete(child));
    child.log = () => stderr;
    return child;
  }
  t.after(async () => {
    await Promise.all([...children].map(async (child) => {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }));
    rmSync(root, { recursive: true, force: true });
  });
  const supervise = (entry = server) => start(helper, [process.execPath, entry, root, bundle]);
  return { root, bundle, path, start, supervise };
}

function buildDesktop(root, bundle) {
  const contents = join(root, 'Desktop.app/Contents');
  const executable = join(contents, 'MacOS/Desktop');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  execFileSync('swiftc', ['test/Desktop.swift', '-o', executable]);
  execFileSync('plutil', ['-convert', 'xml1', '-o', join(contents, 'Info.plist'), '--', '-'], {
    input: JSON.stringify({
      CFBundleIdentifier: bundle,
      CFBundleExecutable: 'Desktop',
      CFBundlePackageType: 'APPL',
      LSUIElement: true,
    }),
  });
  return executable;
}

test('desktop and helper lifecycle in a real macOS login session', { timeout: 30000 }, async (t) => {
  const { root, path, bundle, start, supervise } = sandbox(t);
  const executable = buildDesktop(root, bundle);
  async function launch() {
    const app = start(executable, []);
    await once(app.stdout, 'data');
    return app;
  }
  async function serverPID() {
    for await (const socket of connections({ path })) return await ping(socket);
  }

  const agent = supervise();
  await until(() => existsSync(join(root, 'server.lock')));
  await delay(200);
  assert.equal(existsSync(path), false);
  let app = await launch();
  const client = connections({ path });
  const { value: socket } = await client.next();
  const first = await ping(socket);
  await until(() => agent.log().includes(`Server ${first} ready`));

  app.stdin.write(Buffer.from([1])); // Close the last window and cancel Quit.
  await once(app.stdout, 'data');
  const duplicate = supervise();
  assert.equal((await once(duplicate, 'close'))[0], 1);
  assert.match(duplicate.log(), /lock/);
  assert.equal(await ping(socket), first);

  process.kill(first, 'SIGKILL');
  const { value: replacement } = await client.next();
  const second = await ping(replacement);
  assert.notEqual(second, first);
  assert.match(agent.log(), /Retrying in 0.25s/);
  process.kill(second, 'SIGKILL');
  const recovered = await ping((await client.next()).value);
  assert.match(agent.log(), /Retrying in 0.5s/);
  await client.return();

  app.stdin.write(Buffer.from([2]));
  assert.equal((await once(app, 'exit'))[0], 0);
  await until(() => !running(recovered) && !existsSync(path));
  assert.ok(running(agent.pid));

  app = await launch();
  const third = await serverPID();
  app.kill('SIGKILL');
  await once(app, 'exit');
  await until(() => !running(third) && !existsSync(path));

  app = await launch();
  const fourth = await serverPID();
  app.kill('SIGKILL');
  app = await launch();
  const current = await serverPID();
  await until(() => current === fourth || !running(fourth));
  assert.equal(await serverPID(), current);

  // Hold the server inside the interval between losing its owner and
  // handling EOF. It must still exclude a competing helper in this interval.
  process.kill(current, 'SIGSTOP');
  try {
    agent.kill('SIGKILL');
    await once(agent, 'exit');
    const contender = supervise();
    assert.equal((await once(contender, 'close'))[0], 1);
    assert.match(contender.log(), /lock/);
    assert.ok(existsSync(path));
  } finally {
    process.kill(current, 'SIGCONT');
  }
  await until(() => !running(current) && !existsSync(path));

  // A replacement helper must discover the already running app at startup.
  const next = supervise();
  const final = await serverPID();
  next.kill('SIGTERM');
  assert.equal((await once(next, 'exit'))[0], 0);
  assert.equal(running(final), false);
  assert.equal(existsSync(path), false);
});

test('a child that never acknowledges readiness is reaped and retried', async (t) => {
  const { root, bundle, start, supervise } = sandbox(t);
  const app = start(buildDesktop(root, bundle), []);
  await once(app.stdout, 'data');
  const stalled = join(root, 'stalled.mjs');
  writeFileSync(stalled, `
    import { Socket } from 'node:net';
    new Socket({ fd: Number(process.argv[3]) }).resume();
  `);
  const agent = supervise(stalled);
  await until(() => agent.log().includes('Retrying'), 8000);
  assert.match(agent.log(), /timed out/);
  assert.doesNotMatch(agent.log(), /ready at/);
});

test('a non-socket at the runtime path is preserved', async (t) => {
  const { path, supervise } = sandbox(t);
  writeFileSync(path, 'keep');
  assert.equal((await once(supervise(), 'exit'))[0], 1);
  assert.equal(readFileSync(path, 'utf8'), 'keep');
});
