import { previewFields, withPreview } from './preview.mjs';
import { activityLabel, registerActivity } from './activity.mjs';
import { registerDiagram } from './diagram.mjs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { deserializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { z } from 'zod';
import { registerMaintenance } from './maintenance.mjs';
import { registerLayout } from './layout.mjs';
import { registerFrames } from './frames.mjs';
import { registerShapes } from './shapes.mjs';
import { validateReplacement, move } from './document.mjs';
import { readBoard } from './read.mjs';
import { failure, problem } from './errors.mjs';
import { draw, drawingItems, frameSpec } from './draw.mjs';

const id = z.string().trim().min(1).max(256).regex(/^[^\x00-\x1f]+$/);
const binding = z.strictObject({ threadId: id });
const uri = 'ui://whiteboards/editor.html';
const assetId = z.string().regex(/^[0-9a-f]{64}$/);
const data = z.base64().min(1).max(4 * 1024 * 1024);
const documentSchema = z.record(z.string(), z.unknown());

function response(result) {
  return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
}

function registerBoards(server, store, thread, panels) {
  // Panel RPC has its own allowlisted session without an agent panel registry.
  // No caller-controlled argument can opt out of the agent write checks.
  function requireClean(boardId = 'default') {
    const dirty = panels?.active?.(thread).find(p => p.boardId === boardId && p.unsaved);
    if (dirty) throw problem('UNSAVED_CHANGES', 'This board has unsaved panel edits.',
      'Save the pending edits and check the current revision before retrying.', { boardId, revision: dirty.revision });
  }
  const documents = {
    requireClean,
    read: (...args) => store.read(...args),
    currentRevision: (...args) => store.currentRevision(...args),
    update(owner, args) {
      // An awaited frame measurement may have let another tab become dirty.
      requireClean(args.boardId);
      return store.update(owner, args);
    },
  };
  function tool(name, description, shape, operation, readOnlyHint = true, hints = {}) {
    server.registerTool(name, {
      description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint, openWorldHint: false, ...hints },
    }, async args => {
      try {
        if (shape.expectedRevision || name === 'board_asset_put') requireClean(args.boardId);
        const result = await operation(args);
        if (name === 'board_read' && args.activity) activity?.announce(args, result);
        activity?.updated(name, args, result);
        return response(result);
      } catch (error) {
        return failure(error, args.boardId ?? 'default');
      }
    });
  }
  const activity = panels && registerActivity(tool, store, thread, panels.activity, id);
  registerAppResource(server, 'Whiteboard editor', uri, {}, () => ({
    contents: [{
      uri, mimeType: RESOURCE_MIME_TYPE,
      text: readFileSync(new URL('../dist/editor.html', import.meta.url), 'utf8'),
      _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } } },
    }],
  }));
  const openArgs = { boardId: id.optional(), name: id.optional() };
  const open = ({ boardId = 'default', name }) =>
    store.open(thread, boardId, name);
  if (panels) {
    tool('board_open', 'Prepare the whiteboard for T3 Code’s docked right sidebar. Omit boardId for the default board. Follow next, including the second preview_open with tabId and open=true for a new tab. Draw directly on a live board without reopening.', openArgs, args => {
      const board = open(args);
      return { ...board, ...panels.open(thread, board.boardId) };
    }, false);
  }
  registerAppTool(server, 'board_open_inline', {
    description: 'Use only for an explicit inline chat request or when preview tabs are unavailable.',
    inputSchema: z.strictObject(openArgs),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: uri } },
  }, args => response(open(args)));
  tool('board_list', 'List boards and connected viewers with activitySubscribed, activityVisible, outdated, selections and unsaved status. Check before editing a visible board.', {}, () => {
    const result = store.list(thread);
    const active = panels?.active?.(thread)?.map(panel => {
      const current = result.boards.find(board => board.boardId === panel.boardId);
      if (panel.revision === current?.revision && !panel.unsaved) return panel;
      return { ...panel, stale: true, selectedShapeIds: [], selection: undefined };
    });
    if (active?.length) result.panels = active;
    return result;
  });
  tool('board_read', 'Read a saved snapshot or compact shapes. sinceRevision compares cached compact records, optionally in one frame, returning mode delta, full or refresh. Filters imply compact. Use scope selection for one synced panel, frameId for descendants, view graph with frameId for nodes and edges, view preview with search for short matches. Targeted unpinned reads highlight for 12s. Add activity to a frame or shapeIds read for a 30s public task. Follow nextOffset with offset.', {
    boardId: id, revision: z.int().positive().optional(), sinceRevision: z.int().positive().optional(), compact: z.boolean().optional(),
    view: z.enum(['graph', 'preview']).optional(),
    ...(panels && { activity: activityLabel.optional() }),
    scope: z.literal('selection').optional(), panelId: id.optional(), frameId: id.optional(), pageId: id.optional(),
    type: id.optional(), search: id.optional(), shapeIds: z.array(id).min(1).max(500).optional(),
    limit: z.int().min(1).max(500).optional(), offset: z.int().nonnegative().optional(),
  }, args => readBoard(store, thread, panels, args));
  registerDiagram(tool, documents, thread, panels, id);
  tool('board_draw', 'Append editable items in one save. Omit frame x and y to append below content or use frame.relative. fit:true grows around items with 40px padding and blocks warnings. reflow:true shifts affected lower frames on growth. Batch relative boxes, code or notes in one frame without x,y. Use relative:{anchor,side} per item. Anchor is a saved sibling ID or @1 for the first earlier item, @2 for the second, etc. Use type code with code and language for source snippets. Connect boxes by key with connector from/to. dryRun checks manual layouts for collisions and clipping without saving. Use expectedRevision 0 ONLY to create a missing board. Use summary=true when IDs are unnecessary. Coordinates are page pixels or local to frameId. Up to 500 generated shapes.', {
    boardId: id.optional().describe('Defaults to default'), expectedRevision: z.int().nonnegative(),
    pageId: id.optional().describe('Required on multi-page boards unless frameId is set'), frameId: id.optional(),
    ...previewFields, frame: frameSpec.optional(), fit: z.boolean().optional(), reflow: z.boolean().optional(), dryRun: z.boolean().optional(), summary: z.boolean().optional(), items: drawingItems,
  }, args => withPreview(documents,thread,panels,args, db=>draw(db,thread,args,panels)), false);
  tool('board_history', 'List up to 50 saved revisions, newest first.', {
    boardId: id, before: z.int().positive().optional(),
  }, ({ boardId, before }) => store.history(thread, boardId, before));
  tool('board_update', 'Save only a complete tldraw document snapshot or {}. Never pass a compact result. Use expectedRevision 0 to create, or the revision just read to update. On conflict read again before merging.', {
    boardId: id, name: id.optional(), expectedRevision: z.int().nonnegative(),
    snapshot: z.union([documentSchema, z.base64().max(256 * 1024).describe('Editor transport only: gzip JSON')]),
    assets: z.array(z.strictObject({ assetId, data })).optional(),
  }, (args) => {
    try {
      if (typeof args.snapshot === 'string') {
        const bytes = gunzipSync(Buffer.from(args.snapshot, 'base64'), { maxOutputLength: 4 * 1024 * 1024 });
        args.snapshot = documentSchema.parse(JSON.parse(bytes.toString()));
      }
      if (Object.keys(args.snapshot).length) {
        if (Object.keys(args.snapshot).some(key => !['schema', 'store'].includes(key))) {
          throw new Error('Save the document only. A compact response or session is not a snapshot.');
        }
        validateReplacement(args.snapshot);
      }
    } catch (error) {
      throw problem('INVALID_SNAPSHOT', error.message, 'Use the full board_read snapshot or reopen and save in the editor.');
    }
    return documents.update(thread, args);
  }, false);
  tool('board_move', 'Move selected tldraw shapes by ID in parent coordinates. Use the current saved revision and explicit shape IDs from the selection or board_read.', {
    boardId: id, expectedRevision: z.int().positive(), shapeIds: z.array(id).min(1).max(500),
    ...previewFields, dx: z.number().finite(), dy: z.number().finite(),
  }, args => withPreview(documents,thread,panels,args, db=>move(db,thread,args)), false);
  registerMaintenance(tool, documents, thread, panels, id);
  registerLayout(tool, documents, thread, panels, id);
  registerShapes(tool, documents, thread, panels, id);
  registerFrames(tool, documents, thread, panels, id);
  tool('board_asset_put', 'Store base64 binary data for an existing board. Reference the returned assetId in its snapshot.', {
    boardId: id, data,
  }, (args) => store.putAsset(thread, args), false);
  tool('board_asset_read', 'Read a board asset as base64.', {
    boardId: id, assetId,
  }, (args) => store.readAsset(thread, args));
  return activity;
}

// Each socket owns its SDK instance. The private first frame is consumed once
// and cannot be sent again as an MCP request or used to change the binding.
export function session(store, panels) {
  let peer, activity;
  return {
    async handle(line) {
      if (!peer) {
        if (line === 'ping') return `pong ${process.pid}`;
        const { threadId } = binding.parse(JSON.parse(line));
        const server = new McpServer({ name: 't3-whiteboards', version: '0.16.0' }, {
          instructions: 'Use board_list for current revisions and small selections. Wait for pending edits to be saved. Use board_diagram for fitted flowcharts, steps, comparisons or sequences with notes, frameId and patch to extend flows, board_draw for code or manual geometry, board_edit with replace for exact code edits, preview:true on draw/edit/move for local proposals in a frame, board_read sinceRevision for compact changes, board_inspect for saved layout issues, board_repair for selected frame stacks, and filtered board_read for details. For longer work declare a short public activity on board_read or board_activity, then finish or clear it. Pass the current revision for writes. Never use a compact read as a snapshot.',
        });
        activity = registerBoards(server, store, threadId, panels);
        const [client, transport] = InMemoryTransport.createLinkedPair();
        await server.connect(transport);
        peer = client;
        return 'ready';
      }

      const message = deserializeMessage(line);
      // The socket loop admits one operation at a time so shutdown can await
      // its reply. MCP notifications have no response.
      if (message.id === undefined || !message.method) {
        await peer.send(message);
        return;
      }
      const { id } = message;
      const reply = Promise.withResolvers();
      peer.onmessage = response => {
        if (response.id !== id) return;
        // Schema errors occur in the SDK before the tool callback runs.
        const result = response.result;
        if (result?.isError && !result.structuredContent) {
          result.structuredContent = failure(new Error(result.content[0]?.text)).structuredContent;
        }
        reply.resolve(JSON.stringify(response));
      };
      try {
        await peer.send(message);
        return await reply.promise;
      } finally {
        peer.onmessage = undefined;
      }
    },
    close: () => { activity?.close(); return peer?.close(); },
  };
}
