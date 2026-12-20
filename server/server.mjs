import { chmodSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { BoardStore } from './store.mjs';
import { startPanels } from './panel.mjs';
import { session } from './session.mjs';

export async function listen(path, handle, root = dirname(path)) {
  const store = new BoardStore(root);
  const clients = new Map();
  let panels;
  let closing;

  async function serve(socket, lines) {
    const client = handle ? { handle } : session(store, panels);
    try {
      for await (const line of lines) {
        if (closing || socket.destroyed) break;
        // Finish an admitted operation even if its client has gone away.
        const reply = await client.handle(line);
        if (reply !== undefined && socket.writable) socket.write(reply + '\n');
      }
    } catch {
      socket.destroy();
    } finally {
      clients.delete(lines);
      await client.close?.();
      socket.destroySoon();
    }
  }

  const server = createServer((socket) => {
    if (closing) return socket.destroy();
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => lines.close());
    clients.set(lines, serve(socket, lines));
  });

  server.listen(path);
  await once(server, 'listening');
  chmodSync(path, 0o600);
  try {
    if (!handle) panels = await startPanels(store, { directory: dirname(path) });
  } catch (error) {
    server.close();
    throw error;
  }
  return function stop() {
    if (!closing) {
      const closed = new Promise((resolve) => server.close(resolve));
      closing = Promise.all([closed, panels?.close(), ...clients.values()]).finally(() => store.close());
      // Stop reading now, including queued lines. Each loop ends its socket
      // after the current handler returns, without waiting for an idle peer.
      for (const lines of clients.keys()) lines.close();
    }
    return closing;
  };
}

if (import.meta.main) {
  process.umask(0o077);
  const [path, descriptor] = process.argv.slice(2);
  if (!path || !descriptor) throw new Error('Start the server through whiteboard-helper');

  // The helper is the sole owner of the other end of this socket pair.
  const owner = new Socket({ fd: Number(descriptor), readable: true, writable: true });
  const started = listen(path, undefined, join(homedir(), '.t3-whiteboards'));
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    // Bound draining even if the helper died and cannot enforce its timeout.
    const deadline = setTimeout(() => process.exit(1), 5000);
    owner.destroy();
    const stop = await started;
    await stop();
    clearTimeout(deadline);
  }
  owner.on('close', shutdown).on('error', shutdown).resume();
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  await started;
  if (!stopping) owner.write('R');
}
