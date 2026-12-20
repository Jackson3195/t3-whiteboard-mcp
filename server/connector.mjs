import { createInterface } from 'node:readline';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { serializeMessage, deserializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { connections } from './client.mjs';

const threadId = process.env.T3CODE_THREAD_ID?.trim();
if (!threadId || threadId.length > 256 || /[\x00-\x1f]/.test(threadId)) {
  console.error('Missing or invalid T3CODE_THREAD_ID. Start this connector from a T3 Code conversation.');
  process.exit(1);
}

const stdio = new StdioServerTransport();
const controller = new AbortController();
const pending = new Map();
const queued = [];
let active;
let initialize;
let initialized;
let serverVersion;
let wake;
let ended = false;

function forward(message) {
  if (!active || active.destroyed) {
    queued.push(message);
    wake?.();
    return;
  }
  if (message.method && message.id !== undefined) pending.set(message.id, message);
  if (message.method === 'notifications/initialized') initialized = message;
  active.write(serializeMessage(message));
}

function finishIfDone() {
  if (ended && !pending.size && !queued.length) controller.abort();
}

async function bridge(socket) {
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  socket.once('close', () => lines.close());
  const reader = lines[Symbol.asyncIterator]();
  const timeout = setTimeout(() => socket.destroy(), 5000);
  try {
    socket.write(JSON.stringify({ threadId }) + '\n');
    const first = await reader.next();
    if (first.done) return;
    if (first.value !== 'ready') throw new Error('Whiteboard server rejected the thread binding.');

    // Restore only the MCP handshake. A lost save reply is ambiguous and
    // replaying that write could overwrite changes made by another session.
    if (initialize) {
      socket.write(serializeMessage(initialize));
      const reply = await reader.next();
      if (reply.done) return;
      const { result } = deserializeMessage(reply.value);
      if (!result) throw new Error('Could not restore MCP session.');
      if (initialized) socket.write(serializeMessage(initialized));
      if (serverVersion !== result.serverInfo.version) {
        serverVersion = result.serverInfo.version;
        await stdio.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
      }
    }
    clearTimeout(timeout);
    active = socket;
    for (const message of queued.splice(0)) forward(message);
    for await (const line of reader) {
      const message = deserializeMessage(line);
      if (message.id !== undefined && !message.method) {
        if (pending.get(message.id)?.method === 'initialize' && message.result) {
          initialize = pending.get(message.id);
          serverVersion = message.result.serverInfo.version;
        }
        pending.delete(message.id);
      }
      await stdio.send(message);
      finishIfDone();
    }
  } finally {
    clearTimeout(timeout);
    active = undefined;
    lines.close();
    socket.destroy();
    for (const id of pending.keys()) {
      await stdio.send({ jsonrpc: '2.0', id, error: {
        code: -32000, message: 'Whiteboard connection lost. A save may have committed. Read before retrying.',
      } });
    }
    pending.clear();
    finishIfDone();
  }
}

stdio.onmessage = forward;
stdio.onerror = (error) => console.error(error.message);
process.stdin.once('end', () => {
  ended = true;
  wake?.();
  finishIfDone();
});
await stdio.start();
try {
  while (!controller.signal.aborted) {
    try {
      for await (const socket of connections({ signal: controller.signal })) {
        try {
          await bridge(socket);
        } catch (error) {
          if (!['ECONNRESET', 'EPIPE'].includes(error.code)) throw error;
        }
      }
    } catch (error) {
      if (!initialize || !['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.cause?.code)) throw error;
      // A rebuild can outlast the restart window. Keep the host session
      // idle and let its next request wake us, without polling or spawning.
      const next = Promise.withResolvers();
      wake = next.resolve;
      for (const message of queued.splice(0)) {
        if (message.id !== undefined && message.method) {
          await stdio.send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: error.message } });
        }
      }
      finishIfDone();
      if (!ended) await next.promise;
      wake = undefined;
    }
  }
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  await stdio.close();
}
