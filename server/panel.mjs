import { activityHub } from './activity.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { session } from './session.mjs';
import { panelSessions } from './panel-sessions.mjs';

const secret = () => randomBytes(32).toString('base64url');
const context = z.strictObject({
  boardId: z.string().min(1).max(256), revision: z.int().positive(),
  unsaved: z.boolean(), selectedShapeIds: z.array(z.string().max(256)).max(500),
  selectionCount: z.int().nonnegative().optional(), selectionOverflow: z.boolean().optional(),
  selection: z.array(z.strictObject({
    id: z.string().max(256), type: z.string().max(128).optional(), text: z.string().max(120).optional(),
    nodeKey: z.string().max(80).optional(), color: z.string().max(128).optional(), parentId: z.string().max(256).optional(), frame: z.string().max(120).optional(),
  })).max(10).optional(),
});
const request = z.strictObject({
  id: z.int().positive(),
  name: z.enum(['board_list', 'board_read', 'board_history', 'board_update', 'board_open_inline', 'board_asset_read']),
  args: z.record(z.string(), z.unknown()),
});

// Only a bound MCP session can issue a launch ticket. The browser never supplies
// a thread ID, an MCP method, or a credential in a request URL.
export async function startPanels(store, { commandTimeout = 4000, directory = store.root } = {}) {
  let closing = false;
  function cancelCommands(client) {
    for (const pending of client.pending.values()) pending.reject(new Error('Whiteboard panel disconnected.'));
    client.pending.clear();
  }
  const sessions = panelSessions(directory);
  const clients = new Map();
  const activity = activityHub(clients);
  // Pin the served editor and its identifier to this server lifetime.
  // Old tabs reconnect without fetching the new HTML.
  const html = readFileSync(new URL('../dist/editor.html', import.meta.url), 'utf8');
  const editorBuild = createHash('sha256').update(html).digest('hex').slice(0, 16);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const server = createServer((req, res) => {
    if (!hosts.has(req.headers.host) || req.method !== 'GET' || !/^\/board\/[a-f0-9]{24}$/.test(req.url)) {
      return res.writeHead(404).end();
    }
    try {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
          "img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors 'none'; " +
          "base-uri 'none'; form-action 'none'; connect-src ws://" + req.headers.host,
      }).end(html.replace('<html ', `<html data-panel data-build="${editorBuild}" `));
    } catch {
      res.writeHead(503).end('Build the whiteboard editor first.');
    }
  });
  server.on('upgrade', (req, socket, head) => {
    if (!hosts.has(req.headers.host) || req.headers.origin !== 'http://' + req.headers.host || !/^\/live\/board\/[a-f0-9]{24}$/.test(req.url)) {
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, ws => connect(ws, req.url.slice(5)));
  });

  function connect(ws, path) {
    const timer = setTimeout(() => ws.terminate(), 10000);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(timer);
      clients.delete(ws);
    });
    ws.once('message', (bytes) => {
      if (closing || bytes.length !== 43) return ws.close(4401, 'Reopen this board from chat');
      let entry;
      try { entry = sessions.authenticate(path, bytes.toString()); }
      catch { return ws.close(1011, 'Could not restore the board session.'); }
      if (!entry) return ws.close(4401, 'Reopen this board from chat');
      clearTimeout(timer);
      // A resume credential may be used by two tabs. Never share their
      // selections, commands, or current boards.
      const client = { ticket: entry, panelId: secret(), boardId: entry.boardId, pending: new Map() };
      clients.set(ws, client);
      const rpc = session(store);
      let queue = rpc.handle(JSON.stringify({ threadId: entry.thread }));
      ws.on('close', () => {
        cancelCommands(client);
        queue.finally(() => rpc.close());
      });
      const send = value => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
      };
      send({ ready: entry.boardId, resume: entry.resume, activityV1: true, editorBuild });
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
          if (msg.requestId !== undefined) {
            const pending = client.pending.get(msg.requestId);
            if (!pending) return;
            client.pending.delete(msg.requestId);
            if (typeof msg.error === 'string') pending.reject(new Error(msg.error));
            else if (msg.boardId !== pending.boardId || msg.revision !== pending.revision
                || client.boardId !== pending.boardId || msg.command !== pending.command) {
              pending.reject(new Error('Stale or mismatched panel response.'));
            } else pending.resolve({ value: msg.value, panelId: client.panelId });
            return;
          }
          if (msg.context) {
            client.context = context.parse(msg.context);
            // Older bundles truncated the IDs at 500 without reporting a count.
            const { selectionCount, selectionOverflow, selectedShapeIds } = client.context;
            if (selectionOverflow || selectionCount > 500 || (selectionCount === undefined && selectedShapeIds.length === 500)) {
              client.context.selectedShapeIds = [];
              client.context.selectionOverflow = true;
              delete client.context.selection;
            }
            const joined = !client.activity || client.boardId !== client.context.boardId || msg.resubscribe === true;
            client.boardId = client.context.boardId;
            client.activity = msg.activityV1 === true;
            client.legacy = !Object.hasOwn(msg, 'activityV1');
            client.editorBuild = typeof msg.editorBuild === 'string' && /^[a-f0-9]{16}$/.test(msg.editorBuild)
              ? msg.editorBuild : undefined;
            client.activityVisible = typeof msg.activityVisible === 'boolean' ? msg.activityVisible : undefined;
            if (joined && client.activity) activity.replay(ws, client);
            return;
          }
        } catch { return ws.close(4400, 'Invalid panel message'); }
        queue = queue.then(async () => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const { id, name, args } = request.parse(msg);
          // Reuse the same strict argument validation, revision checks and asset
          // handling as the stdio client. Only editor operations are exposed.
          const reply = JSON.parse(await rpc.handle(JSON.stringify({
            jsonrpc: '2.0', method: 'tools/call', id, params: { name, arguments: args },
          })));
          const result = reply.result;
          if (reply.error || result.isError) send({ id, error: reply.error?.message ?? result.content[0].text });
          else send({ id, value: result.structuredContent });
        }).catch(() => ws.close(4400, 'Invalid panel request'));
      });
    });
  }

  async function listen(port) {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  }
  try {
    try { await listen(sessions.port); }
    catch (error) {
      // A different application may have taken the old port while T3 was off.
      if (!sessions.port || error.code !== 'EADDRINUSE') throw error;
      await listen(0);
    }
    sessions.rememberPort(server.address().port);
  } catch (error) {
    sessions.close();
    server.close();
    throw error;
  }
  const port = server.address().port;
  const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
  const cleanup = setInterval(sessions.cleanup, 60000);
  store.onRevision = (thread, boardId, revision) => {
    for (const [ws, client] of clients) {
      if (client.ticket.thread === thread && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ boardId, revision }));
      }
    }
  };
  return {
    activity,
    open(thread, boardId) {
      const active = [...clients.values()].findLast(c => c.ticket.thread === thread && c.boardId === boardId);
      return {
        existingPath: active?.ticket.path,
        target: { kind: 'environment-port', port, path: sessions.issue(thread, boardId) },
        // T3 registers the browser surface after the first reveal. An explicit
        // second reveal selects that surface in the dock and closes the float.
        next: 'Check preview_status. For a matching existingPath tab you can control, call preview_open({tabId, open:true}) without navigating. Otherwise call preview_open({target, reuseExistingTab:false, open:true}), then always call preview_open({tabId, open:true}) with the returned tabId and no target or URL to dock it in the right sidebar. A visible floating preview is not enough. Leave the sidebar open. Never print the single-use link.',
      };
    },
    active(thread) {
      return [...clients.values()].filter(c => c.ticket.thread === thread && c.context)
        .map(c => {
          const outdated = c.editorBuild !== editorBuild;
          return { ...c.context, path: c.ticket.path, panelId: c.panelId,
            activitySubscribed: c.activity, activityVisible: c.activityVisible,
            editorBuild: c.editorBuild, outdated,
            ...(outdated && { action: 'Save any drafts and reload this browser tab to load the current editor.' }) };
        });
    },
    async command(thread, panelId, message) {
      const matches = [...clients].filter(([ws, c]) => ws.readyState === WebSocket.OPEN &&
        c.ticket.thread === thread && c.boardId === message.boardId && (!panelId || panelId === c.panelId));
      if (closing || !matches.length) throw new Error('Open a live side panel for this board first.');
      if (matches.length !== 1) throw new Error('Multiple panels match. Specify panelId from board_list.');
      const [ws, client] = matches[0];
      const requestId = secret();
      const reply = Promise.withResolvers();
      const timeout = setTimeout(() => reply.reject(new Error('Panel command timed out.')), commandTimeout);
      client.pending.set(requestId, { ...reply, ...message });
      try {
        ws.send(JSON.stringify({ ...message, requestId, deadline: Date.now() + commandTimeout }));
        return await reply.promise;
      } finally {
        clearTimeout(timeout);
        client.pending.delete(requestId);
      }
    },
    close() {
      closing = true;
      activity.close();
      for (const client of clients.values()) cancelCommands(client);
      clearInterval(cleanup);
      sessions.close();
      store.onRevision = undefined;
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      return new Promise(resolve => server.close(resolve));
    },
  };
}
