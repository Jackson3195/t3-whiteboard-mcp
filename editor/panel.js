import { frameCommands } from './frames.js';

// The URL is just a locator after launch. Keep the resume credential in
// this browser profile, keyed by the random panel path, never in the URL.
// Some embedded views disable persistent storage. Fall back to tab storage.
function recall(key) {
  for (const storage of ['sessionStorage', 'localStorage']) {
    try {
      const value = window[storage].getItem(key);
      if (value) return value;
    } catch { /* storage unavailable */ }
  }
}

function remember(key, value) {
  for (const storage of ['sessionStorage', 'localStorage']) {
    try {
      if (value === null) window[storage].removeItem(key);
      else window[storage].setItem(key, value);
    } catch { /* the open tab can still use its in-memory session */ }
  }
}

export function panelApp() {
  const editorBuild = document.documentElement.dataset.build;
  let supportsActivity = false, listener, activityVisible = true, outdated = false;
  let socket, ready = false, serial = 0, lastContext;
  const pending = new Map();
  const revisions = new Map();
  const theme = window.matchMedia('(prefers-color-scheme: dark)');
  const key = 'whiteboard:' + location.pathname;
  function publishContext(resubscribe = false) {
    if (!ready || !lastContext) return;
    // Pre-0.13 servers use a strict selection schema. New servers only send
    // activity frames to a viewer that explicitly negotiated support.
    const context = supportsActivity ? lastContext : { ...lastContext,
      selection: lastContext.selection?.map(({ nodeKey, ...rest }) => rest) };
    const activityV1 = supportsActivity && listener?.boardId === context.boardId;
    socket.send(JSON.stringify({ context, activityV1, resubscribe, editorBuild, activityVisible }));
  }

  const app = {
    setActivityVisible(value) {
      activityVisible = value;
      publishContext();
    },
    watchActivity(boardId, callback) {
      listener = { boardId, callback };
      publishContext(true);
      return () => { listener = undefined; };
    },
    frames: frameCommands(),
    getHostContext: () => ({ theme: theme.matches ? 'dark' : 'light', outdated }),
    getHostCapabilities: () => ({ updateModelContext: {} }),
    sendSizeChanged() {},
    setUnsaved(unsaved) {
      if (lastContext && lastContext.unsaved !== unsaved) {
        lastContext = { ...lastContext, unsaved };
        publishContext();
      }
    },
    async updateModelContext({ structuredContent }) {
      if (lastContext?.boardId !== structuredContent.boardId) remember(key + ':board', structuredContent.boardId);
      lastContext = structuredContent;
      publishContext();
    },
    callServerTool({ name, arguments: args }) {
      if (!ready) throw new Error('Board disconnected. Reopen from chat if the connection does not return.');
      const id = ++serial;
      const request = Promise.withResolvers();
      socket.send(JSON.stringify({ id, name, args }));
      pending.set(id, request);
      return request.promise;
    },
    watch(boardId, callback) {
      app.changed = () => callback(revisions.get(boardId) ?? 0);
      app.changed();
      return () => { app.changed = null; };
    },
    async connect() {
      // T3 may restore the original navigation with its already spent hash.
      const saved = recall(key);
      let token = saved || location.hash.slice(1);
      if (!token) throw new Error('This browser has no saved session for this tab. Ask T3 Code to reopen your whiteboard in the original chat.');
      history.replaceState(null, '', location.pathname);
      theme.onchange = () => app.onhostcontextchanged?.(app.getHostContext());
      let started = false, attempts = 0;
      function connect() {
        socket = new WebSocket('ws://' + location.host + '/live' + location.pathname);
        socket.onopen = () => socket.send(token);
        socket.onmessage = ({ data }) => {
          const msg = JSON.parse(data);
          if (msg.ready) {
            token = msg.resume;
            remember(key, token);
            supportsActivity = msg.activityV1 === true;
            outdated = !!msg.editorBuild && msg.editorBuild !== editorBuild;
            ready = true;
            attempts = 0;
            app.onhostcontextchanged?.({ disconnected: false, expired: false, outdated });
            if (!started) {
              started = true;
              app.ontoolresult({ structuredContent: { boardId: (saved && recall(key + ':board')) || msg.ready } });
            } else {
              publishContext();
              app.callServerTool({ name: 'board_list', arguments: {} }).then(({ structuredContent }) => {
                for (const board of structuredContent.boards) changed(board);
              }).catch(() => {});
            }
          } else if (msg.activity) {
            if (listener?.boardId === msg.boardId) listener.callback(msg.activity);
          } else if (msg.command) {
            const ws = socket;
            const connected = () => ws === socket && ws.readyState === WebSocket.OPEN;
            const { command, requestId, boardId, revision } = msg;
            const reply = result => {
              if (connected()) ws.send(JSON.stringify({ command, requestId, boardId, revision, ...result }));
            };
            app.frames.execute(msg, connected).then(value => reply({ value }), e => reply({ error: e.message }));
          } else if (msg.id) {
            const request = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) request.reject(new Error(msg.error));
            else request.resolve({ structuredContent: msg.value });
          } else changed(msg);
        };
        socket.onclose = ({ code }) => {
          ready = false;
          listener?.callback(null);
          for (const request of pending.values()) request.reject(new Error('Disconnected. Check the saved revision before retrying.'));
          pending.clear();
          const expired = code === 4401 || code === 4400;
          app.onhostcontextchanged?.({ disconnected: true, expired });
          if (expired) {
            if (token === recall(key)) {
              remember(key, null);
              remember(key + ':board', null);
            }
            if (!started) app.ontoolresult({ isError: true, content: [{ type: 'text', text: 'This link expired. Reopen the whiteboard from the original chat.' }] });
            return;
          }
          // Leave the editor and any draft mounted through longer restarts.
          // Only restore context and read new revisions. Never replay a write.
          if (++attempts === 5 && !started) {
            app.ontoolresult({ isError: true, content: [{ type: 'text',
              text: 'Waiting for the whiteboard service. If it moved, reopen the board from the original chat.' }] });
          }
          setTimeout(connect, Math.min(5000, 250 * 2 ** Math.min(attempts, 5)));
        };
      }
      function changed({ boardId, revision }) {
        revisions.set(boardId, Math.max(revisions.get(boardId) ?? 0, revision));
        app.changed?.();
      }
      connect();
    },
  };
  return app;
}
