import { once } from 'node:events';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const socketPath = join(homedir(), '.t3-whiteboards', 'run', 'server.sock');

// Only the LaunchAgent can start a server. Give each new connection to the
// caller separately so an interrupted write is never replayed automatically.
export async function* connections({ path = socketPath, timeout = 3000, signal } = {}) {
  let deadline = performance.now() + timeout;
  let backoff = 50;
  while (true) {
    signal?.throwIfAborted();
    const socket = createConnection({ path, signal });
    const closed = new Promise((resolve) => socket.once('close', resolve));
    try {
      await once(socket, 'connect', { signal });
    } catch (error) {
      socket.destroy();
      if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        throw new Error(`Whiteboard server unavailable at ${path}. Check T3 Code and its LaunchAgent.`, { cause: error });
      }
      await delay(Math.min(backoff, remaining), undefined, { signal });
      backoff = Math.min(500, backoff * 2);
      continue;
    }
    // A crash can reset the connection before the consumer starts reading.
    socket.on('error', () => socket.destroy());
    try {
      yield socket;
      await closed;
    } finally {
      socket.destroy();
    }
    // Allow for the supervisor's capped restart delay after a crash.
    deadline = performance.now() + Math.max(timeout, 12000);
    backoff = 50;
  }
}
