import { patchSpec, patchFlow } from './patch.mjs';
import { flow, planFlow } from './flow.mjs';
import { z } from 'zod';
import { documentFor } from './document.mjs';
import { appendItems, appendFrame } from './draw.mjs';
import { layout, fitRows } from './fit-rows.mjs';
import { measurer } from './measure-text.mjs';
import { problem } from './errors.mjs';

const label = z.string().trim().min(1).max(2000);
const participant = label.max(80);
const message = [participant, participant, label.max(180).regex(/^[^\r\n]+$/)];
// Export homogeneous array items to MCP clients that cannot consume draft-07
// tuple schemas. The server still validates each position of the message.
const tuple = z.array(z.union([z.string().max(180), z.boolean()])).min(3).max(4)
  .pipe(z.tuple([...message, z.boolean().optional()]));
const steps = z.strictObject({
  steps: z.array(label).min(1).max(250), direction: z.enum(['down', 'right']).default('down'),
});
const sequence = z.strictObject({
  participants: z.array(participant).min(2).max(12),
  workstreams: z.array(label.max(120)).max(12).default([]),
  phases: z.array(z.strictObject({
    name: label.max(80),
    messages: z.array(tuple)
      .min(1).max(100).describe('Each message is [from, to, text] or [from, to, text, true] for replies'),
    notes: z.array(label.max(180).nullable()).max(12).optional().describe('One sticky per workstream, null to skip'),
  })).min(1).max(50),
});
// Surface the issue from the intended variant instead of an opaque union error.
const diagram = z.union([steps, layout, sequence, flow], {
  error(issue) {
    const input = issue.input;
    const kinds = [input?.steps !== undefined, input?.columns !== undefined || input?.rows !== undefined,
      input?.participants !== undefined || input?.phases !== undefined, input?.nodes !== undefined || input?.edges !== undefined];
    if (kinds.filter(Boolean).length !== 1) {
      return 'Choose exactly one diagram format (steps, columns with rows, participants with phases, or nodes with edges).';
    }
    const detail = issue.errors?.[kinds.indexOf(true)]?.[0];
    if (!detail) return 'Check the fields for the chosen diagram format.';
    const path = detail.path.map(key => typeof key === 'number' ? '[' + key + ']' : '.' + key).join('');
    if (path.includes('.messages[')) {
      return 'Check diagram' + path + '. Use [from, to, text] with an optional fourth boolean for replies.';
    }
    return 'Check diagram' + path + '. ' + detail.message;
  },
});
const coord = z.number().min(-1e7).max(1e7).optional();

function budget(count) {
  if (count > 499) throw new Error('Over 500 shapes including the frame. Split the diagram.');
}

async function planSteps({ steps, direction }, batch) {
  const vertical = direction === 'down';
  const metrics = await batch(steps.map(text => ({ text, size: 18, width: 392 })));
  const widths = metrics.map(m => Math.max(240, Math.min(440, m.w + 48)));
  const heights = metrics.map(m => m.h + 48);
  const maxW = Math.max(...widths), maxH = Math.max(...heights);
  const items = [];
  let x = 40, y = 40;
  for (const [i, text] of steps.entries()) {
    const w = vertical ? maxW : widths[i], h = vertical ? heights[i] : maxH;
    items.push({ type: 'box', key: String(i), x, y, w, h, text });
    if (i) items.push({ type: 'connector', from: String(i - 1), to: String(i) });
    if (vertical) y += h + 80;
    else x += w + 80;
  }
  return { items, frame: { w: vertical ? maxW + 80 : x - 40, h: vertical ? y - 40 : maxH + 80 } };
}

async function planSequence({ participants, workstreams, phases }, batch) {
  const unique = new Set(participants);
  if (unique.size !== participants.length) throw new Error('Duplicate participant.');
  let count = 2 * participants.length + workstreams.length;
  for (const { messages, notes } of phases) {
    if (notes && notes.length !== workstreams.length) throw new Error('Provide one note or null per workstream.');
    for (const [from, to] of messages) {
      if (!unique.has(from) || !unique.has(to) || from === to) throw new Error('Expected two different listed participants.');
    }
    count += 1 + messages.length + (notes?.filter(Boolean).length ?? 0);
  }
  budget(count);
  const requests = [];
  const request = (text, size, width) => requests.push({ text, size, width }) - 1;
  const people = participants.map(name => request(name, 18));
  const headings = workstreams.map(name => request(name, 36));
  const rows = phases.map(p => ({
    marker: request(p.name, 18),
    messages: p.messages.map(m => request(m[2], 20)),
    notes: (p.notes ?? []).map(note => note ? request(note, 18, 152) : null),
  }));
  const metrics = await batch(requests);
  const maxWidth = (ids, min, extra) => Math.max(min, ...ids.map(i => metrics[i].w + extra));
  const cardW = maxWidth(people, 268, 48);
  const markerW = maxWidth(rows.map(r => r.marker), 176, 48);
  const gap = maxWidth(rows.flatMap(r => r.messages), cardW + 92, 80);
  const header = Math.max(64, ...people.map(i => metrics[i].h + 36), ...headings.map(i => metrics[i].h + 12));
  const centers = new Map(participants.map((p, i) => [p, 40 + markerW + 26 + cardW / 2 + i * gap]));
  const right = centers.get(participants.at(-1)) + cardW / 2;
  const items = [];
  let width = right;
  const columns = headings.map((id, i) => {
    const x = width + (i ? 24 : 66);
    width = x + Math.max(200, metrics[id].w);
    items.push({ type: 'text', x, y: 40 + (header - metrics[id].h) / 2, text: workstreams[i], size: 'l' });
    return x;
  });
  const colors = ['light-blue', 'yellow', 'green', 'violet', 'orange', 'light-red'];
  let top = 40 + header;
  for (const [i, { name, messages, notes }] of phases.entries()) {
    const row = rows[i];
    const heights = row.notes.map(id => id == null ? 0 : Math.max(200, metrics[id].h + 48));
    const markerH = Math.max(68, metrics[row.marker].h + 40);
    const height = Math.max(224, messages.length * 56 + 32, markerH + 24, ...heights.map(h => h + 24));
    const mid = top + height / 2;
    items.push({ type: 'box', x: 40, y: mid - markerH / 2, w: markerW, h: markerH, text: name, color: 'violet' });
    for (const [j, [from, to, text, reply]] of messages.entries()) {
      const y = mid + (j - (messages.length - 1) / 2) * 56;
      items.push({ type: 'arrow', x: centers.get(from), y, x2: centers.get(to), y2: y,
        text, color: reply ? 'green' : 'blue', dashed: reply });
    }
    for (const [j, note] of (notes ?? []).entries()) {
      if (note) items.push({ type: 'notes', x: columns[j], y: mid - heights[j] / 2,
        rows: [[note]], colors: [colors[j % colors.length]], height: heights[j] });
    }
    top += height;
  }
  const lanes = [];
  for (const [text, x] of centers) {
    lanes.push({ type: 'box', x: x - cardW / 2, y: 40, w: cardW, h: header, text },
      { type: 'arrow', x, y: 40 + header, x2: x, y2: top, color: 'grey', dash: 'dotted', head: 'none' });
  }
  return { items: [...lanes, ...items], frame: { w: width + 40, h: top + 40 } };
}

export function registerDiagram(tool, store, thread, panels, id) {
  tool('board_diagram', 'Create with frame + diagram, or edit a flow in place with frameId + patch (dryRun optional). Reference nodes by saved key or shape ID, remove edges by arrow ID. Use {nodes,edges} for directed flowcharts, {steps:[...]}, {columns,rows,arrows:true} or {participants,workstreams,phases}. Steps and row arrows stay attached. Omit x and y to append below measured content. A live panel can measure complex shapes. Revision 0 creates a missing board.', {
    boardId: id.optional(), expectedRevision: z.int().nonnegative(), pageId: id.optional(),
    frame: label.max(120).optional(), x: coord, y: coord, diagram: diagram.optional(),
    frameId: id.optional(), patch: patchSpec.optional(), dryRun: z.boolean().optional(),
  }, async args => {
    const doc = documentFor(store, thread, args);
    if (args.patch || args.frameId) {
      if (!args.patch || !args.frameId || !args.expectedRevision || args.diagram || args.frame ||
          args.x !== undefined || args.y !== undefined) throw new Error('Use frameId, patch and the saved revision only.');
      return patchFlow(doc, args, measurer(panels, thread, doc));
    }
    if (!args.frame || !args.diagram || args.dryRun) throw new Error('Creation requires frame and diagram. dryRun is for patches.');
    const { pageId } = doc.target(args.pageId);
    const obstacles = doc.children(pageId);
    const automatic = args.x === undefined && args.y === undefined;
    const originRequired = () => problem('ORIGIN_REQUIRED', 'Specify both x and y for this page.',
      'Open a current panel for automatic placement or choose an unoccupied position using board_read.');
    if ((args.x === undefined) !== (args.y === undefined)) throw originRequired();
    let bottom = -80;
    if (automatic && obstacles.some(s => s.rotation || !['geo', 'frame', 'image', 'video', 'note'].includes(s.type))) {
      const live = panels?.active?.(thread).find(p => p.boardId === doc.boardId);
      if (!live) throw originRequired();
      try {
        const result = await panels.command(thread, live.panelId, {
          command: 'pageBottom', boardId: doc.boardId, revision: doc.revision, pageId,
        });
        bottom = z.number().min(-80).parse(result.value);
      } catch (error) {
        if (error.message === 'Unknown panel command.') throw originRequired();
        throw error;
      }
    } else if (automatic) {
      for (const s of obstacles) {
        const height = s.type === 'note' ? (200 + s.props.growY) * s.props.scale : s.props.h + (s.props.growY ?? 0);
        bottom = Math.max(bottom, s.y + height);
      }
    }
    const y = args.y ?? bottom + 80;
    if (y > 1e7) throw new Error('Specify an origin within the canvas coordinate limits.');
    const batch = measurer(panels, thread, doc);
    const spec = args.diagram;
    const plan = 'nodes' in spec ? await planFlow(spec, batch) : 'steps' in spec ? await planSteps(spec, batch) :
      'columns' in spec ? await fitRows(spec, batch, true) : await planSequence(spec, batch);
    budget(plan.items.length);
    const { w, h } = plan.frame;
    if (w > 1e5 || h > 1e5) throw new Error('Diagram exceeds 100000 px. Split the diagram.');
    const bounds = { x: args.x ?? 0, y, w, h };
    const frameId = appendFrame(doc, pageId, { name: args.frame, ...bounds });
    if ('nodes' in spec) doc.records[frameId].meta.whiteboardDirection = spec.direction;
    const ids = appendItems(doc, frameId, plan.items);
    return { ...doc.commit(), pageId, frameId, bounds, created: ids.length + 1 };
  }, false);
}
