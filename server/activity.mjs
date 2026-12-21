import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const activityLabel = z.string().trim().min(1).max(56).regex(/^[^\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]+$/u);
const lease = 30_000;
const flash = 2_200;
const actions = new Set(['board_draw', 'board_diagram', 'board_edit', 'board_move', 'board_layout', 'frame_update', 'frame_create']);
const coord = z.number().min(-1e7).max(1e7);
const length = z.number().positive().max(1e5);

// Active declarations live only for the lifetime of their MCP session or
// lease. A panel receives remaining time, never a server-clock deadline.
export function activityHub(clients) {
  const active = new Set();
  function send(ws, client, task) {
    const { thread, boardId, expires, event } = task;
    const ttl = expires - Date.now();
    if (!client.activity || client.ticket.thread !== thread || client.boardId !== boardId ||
        ttl <= 0 || ws.readyState !== 1 || ws.bufferedAmount > 65536) return 0;
    try {
      ws.send(JSON.stringify({ boardId, activity: { ...event, ttl } }));
      return 1;
    } catch {
      // A disconnected viewer cannot turn a committed write into a failed reply.
      return 0;
    }
  }
  return {
    publish(task) {
      if (task.event.state === 'working') active.add(task);
      let sent = 0;
      for (const [ws, client] of clients) sent += send(ws, client, task);
      return sent;
    },
    forget(task) { active.delete(task); },
    replay(ws, client) { for (const task of active) send(ws, client, task); },
    close() { active.clear(); },
  };
}

export function registerActivity(tool, store, thread, hub, id) {
  const actor = randomUUID();
  const tasks = new Map();
  function send(boardId, event) {
    return hub?.publish({ thread, boardId, event: { ...event, actor }, expires: Date.now() + flash }) ?? 0;
  }
  function forget(boardId) {
    const task = tasks.get(boardId);
    if (task) {
      clearTimeout(task.timer);
      hub?.forget(task);
      tasks.delete(boardId);
    }
    return task;
  }
  function end(boardId, finish = false) {
    const task = forget(boardId);
    if (!task || task.expires <= Date.now()) return 0;
    if (!finish) return send(boardId, { state: 'clear' });
    return send(boardId, { ...task.event, state: 'done', label: 'Finished' });
  }
  function start(boardId, details) {
    forget(boardId);
    if (tasks.size >= 8) end(tasks.keys().next().value);
    const task = { thread, boardId, expires: Date.now() + lease,
      event: { actor, state: 'working', ...details } };
    task.timer = setTimeout(() => forget(boardId), lease);
    task.timer.unref();
    tasks.set(boardId, task);
    return hub?.publish(task) ?? 0;
  }
  tool('board_activity', 'Mark a public task in live sidebars on this board. Use working with a label and shapeIds or a page zone. Renew within 30s, finish on success or clear on cancellation. No saved changes.', {
    boardId: id, state: z.enum(['working', 'finish', 'clear']),
    label: activityLabel.optional(), agent: activityLabel.max(20).optional(),
    shapeIds: z.array(id).min(1).max(64).optional(),
    zone: z.strictObject({ pageId: id, x: coord, y: coord, w: length, h: length }).optional(),
  }, ({ boardId, state, shapeIds, zone, label, agent = 'Agent' }) => {
    if (state !== 'working') return { sent: end(boardId, state === 'finish') };
    if (!label || !!zone === !!shapeIds) throw new Error('Provide a public label and either shapeIds or zone.');
    const { snapshot, revision } = store.read(thread, boardId);
    const records = snapshot.store ?? {};
    if (zone ? records[zone.pageId]?.typeName !== 'page' : shapeIds.some(k => records[k]?.typeName !== 'shape')) {
      throw new Error('Unknown activity target on this board.');
    }
    return { sent: start(boardId, { shapeIds, zone, label, agent, revision }) };
  }, false);

  return {
    close() { for (const boardId of tasks.keys()) end(boardId); },
    announce(args, result) {
      const { frameId, shapeIds, activity: label, boardId } = args;
      if ((args.revision && args.revision !== store.currentRevision(thread, boardId)) ||
          (!frameId && (!shapeIds || shapeIds.length > 64))) {
        throw new Error('Declare activity on a current frame or up to 64 saved shapes.');
      }
      const ids = frameId ? [frameId] : (result.shapes ?? result.hits).map(s => s.id);
      if (ids.length) start(boardId, { label, agent: 'Agent', shapeIds: ids, revision: result.revision });
    },
    // Only standalone, successful writes get automatic feedback. A declared
    // task spans any number of intermediate edits, no-ops and conflicts.
    updated(name, args, result) {
      if (!actions.has(name) || args.dryRun || result.unchanged) return;
      const { boardId, revision } = result;
      if (tasks.has(boardId)) return;
      const frameId = result.frameId ?? args.frameId;
      const ids = result.shapeIds ?? args.shapeIds;
      const shapeIds = ids?.length && ids.length <= 64 ? ids : frameId && [frameId];
      if (shapeIds) send(boardId, { state: 'done', label: 'Updated', agent: 'Agent', shapeIds, revision });
    },
  };
}
