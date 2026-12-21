import { frameGap, spaceFrames } from './frame-spacing.mjs';
import { layers as rank } from './layers.mjs';
import { path, routeConnectors } from './connectors.mjs';

// The editor and MCP use the same deterministic planner. All coordinates are
// relative to a single parent. The caller applies the plan as one change.
export const modes = ['grid', 'row', 'column', 'rows', 'flow-right', 'flow-down', 'space-frames'];

function inferTarget(nodes, x, y) {
  // board_draw makes loose arrows. Require a unique nearest card within
  // 24 px so that an ambiguous diagram never gets silently rewired.
  let best = null, distance = Infinity;
  for (const node of nodes) {
    const b = node.original;
    const d = Math.hypot(Math.max(0, b.x - x, x - b.x - b.w), Math.max(0, b.y - y, y - b.y - b.h));
    if (d > 24) continue;
    if (d < distance) {
      distance = d;
      best = node;
    } else if (d === distance) best = null;
  }
  return best;
}

function connections(nodes, arrows, bindings) {
  const byId = new Map(nodes.map(n => [n.shape.id, n]));
  return arrows.map(arrow => {
    const attached = bindings.filter(b => b.fromId === arrow.id);
    const target = terminal => {
      if (attached.length) return byId.get(attached.find(b => b.props.terminal === terminal)?.toId);
      const p = arrow.props[terminal];
      return inferTarget(nodes, arrow.x + p.x, arrow.y + p.y);
    };
    const customBend = arrow.props.bend && arrow.props.bend !== arrow.meta?.whiteboardLayoutBend;
    if (!attached.length && (arrow.rotation || customBend || arrow.props.kind !== 'arc')) {
      throw new Error('Use straight, unrotated loose arrows or fully bound connectors.');
    }
    const from = target('start'), to = target('end');
    if (!from || !to || from === to) {
      throw new Error('Cannot identify both endpoints of ' + arrow.id + '. Select both connected shapes and the arrow.');
    }
    return { arrow, from, to, bound: attached.length > 0 };
  });
}

function layers(nodes, edges) {
  if (!edges.length) throw new Error('Flow layout needs arrows. Use a row or column for unconnected shapes.');
  const cards = new Map(nodes.map(key => [key, {key, next:[], forward:[], rank:0}]));
  // Z-order puts a return arrow before its entry edge in some frames.
  // Follow the straight path first in a closed cycle, then its curved links.
  const ordered = [...edges].sort((a,b) => Math.abs(a.arrow.props.bend) - Math.abs(b.arrow.props.bend));
  const ranked = rank(cards, ordered.map(({from,to}) => [from,to]));
  return ranked.map((_, i) => nodes.filter(n => cards.get(n).rank === i));
}

function bands(nodes, edges, mode, columns) {
  if (mode.startsWith('flow-')) return layers(nodes, edges);
  if (mode === 'rows') {
    const rows = [];
    for (const node of [...nodes].sort((a, b) => a.original.y - b.original.y)) {
      if (!rows.length || node.original.y - rows.at(-1)[0].original.y > 12) rows.push([]);
      rows.at(-1).push(node);
    }
    return rows.map(row => row.sort((a, b) => a.original.x - b.original.x));
  }
  const count = mode === 'column' ? 1 : mode === 'row' ? nodes.length : columns ?? Math.ceil(Math.sqrt(nodes.length));
  const result = [];
  for (let i = 0; i < nodes.length; i += count) result.push(nodes.slice(i, i + count));
  return result;
}

export function planLayout({ shapes, bindings, measurements, frame, mode, columns, gap, padding = 40 }) {
  if (!modes.includes(mode)) throw new Error('Unknown layout mode.');
  if (columns !== undefined && mode !== 'grid') throw new Error('columns is only for grid layout.');
  if (columns !== undefined && (!Number.isInteger(columns) || columns < 1 || columns > 500)) {
    throw new Error('Choose a whole number of columns from 1 to 500.');
  }
  if (!shapes.length || shapes.length > 500) throw new Error('Arrange between 1 and 500 shapes.');
  if (new Set(shapes.map(s => s.id)).size !== shapes.length) throw new Error('Duplicate shape IDs.');
  if (shapes.some(s => s.parentId !== (frame?.id ?? shapes[0].parentId))) {
    throw new Error('Layout requires siblings in the same frame or page.');
  }
  if (mode === 'space-frames') {
    if (frame) throw new Error('Use shapeIds to space page frames.');
    return spaceFrames(shapes, gap);
  }
  const nodes = shapes.filter(s => s.type !== 'arrow').map(shape => {
    const original = measurements[shape.id];
    const { w, h, growY } = original;
    return { shape, original, w, h: h + (growY === undefined ? 0 :
      (growY - shape.props.growY) * (shape.type === 'note' ? shape.props.scale : 1)) };
  });
  if (!nodes.length) throw new Error('Select shapes to arrange along with their arrows.');
  const edges = connections(nodes, shapes.filter(s => s.type === 'arrow'), bindings);
  const automaticGap = gap === undefined;
  gap ??= edges.length ? 96 : 32;
  if (edges.length && gap < 24) throw new Error('Allow at least 24 px between connected shapes.');
  const groups = bands(nodes, edges, mode, columns);
  const horizontal = mode === 'flow-right';
  const across = horizontal ? 'h' : 'w', down = horizontal ? 'w' : 'h';
  const originX = frame ? padding : Math.min(...nodes.map(n => n.original.x));
  const originY = frame ? padding : Math.min(...nodes.map(n => n.original.y));

  // A one-cell heading in rows mode spans the table. Flow layers use
  // independent widths so branching paths center under their parent.
  const widths = [];
  for (const row of groups) {
    if (mode === 'rows' && row.length === 1) continue;
    row.forEach((n, i) => { widths[i] = Math.max(widths[i] ?? 0, n[across]); });
  }
  const flow = mode.startsWith('flow-');
  const tracks = groups.map(row => row.map((n, i) =>
    flow || (mode === 'rows' && row.length === 1) ? n[across] : widths[i]));
  // The next frame's title extends above its body. Only increase vertical
  // spacing, including within a column of a left-to-right flow.
  const before = node => automaticGap && node.shape.type === 'frame' ? frameGap : gap;
  const trackGap = (row, i) => horizontal ? before(row[i]) : gap;
  const spans = tracks.map((track, r) => track.reduce((sum, size, i) =>
    sum + size + (i ? trackGap(groups[r], i) : 0), 0));
  const span = Math.max(...spans);
  let depth = 0;
  const updates = [];
  for (const [r, row] of groups.entries()) {
    if (r) depth += horizontal ? gap : Math.max(...row.map(before));
    const height = Math.max(...row.map(n => n[down]));
    let offset = flow ? (span - spans[r]) / 2 : 0;
    for (const [i, node] of row.entries()) {
      if (i) offset += trackGap(row, i);
      const { shape, original } = node;
      const u = offset + (mode === 'rows' ? 0 : (tracks[r][i] - node[across]) / 2);
      const v = depth + (mode === 'rows' ? 0 : (height - node[down]) / 2);
      node.x = originX + (horizontal ? v : u);
      node.y = originY + (horizontal ? u : v);
      const update = { id: shape.id, type: shape.type,
        x: shape.x + (node.x - original.x), y: shape.y + (node.y - original.y) };
      if (original.growY !== undefined) update.props = { growY: original.growY };
      if (mode === 'rows' && !shape.rotation && shape.type === 'geo' && shape.props.geo === 'rectangle') {
        node.h = height;
        update.props = { h: height, growY: 0 };
      }
      updates.push(update);
      offset += tracks[r][i];
    }
    depth += height;
  }
  const routes = routeConnectors(nodes, edges);
  const center = n => ({ x:n.x+n.w/2, y:n.y+n.h/2 });
  const paths = [...routes], bends = [];
  for (const {bound,arrow,from,to} of edges) {
    if (!bound || arrow.props.kind !== 'arc') continue;
    const start = center(from), end = center(to);
    const bend = arrow.props.bend;
    let curve = path(start,end,bend);
    // Changing direction can move a return edge to the inside of a loop.
    // Keep both bindings and try the opposite side before widening the arc.
    if (flow && (horizontal ? from.x >= to.x : from.y >= to.y)) {
      const obstructed = c => nodes.some(n => n !== from && n !== to && c.hits(n,18));
      const opposed = !bend && edges.some(e => e.from === to && e.to === from && !e.arrow.props.bend);
      if (opposed || obstructed(curve)) {
        const candidates = bend ? [-bend] : [];
        for (let i=1; i<=64; i++) candidates.push(i*40,-i*40);
        curve = candidates.map(b => path(start,end,b)).find(c => !obstructed(c));
        if (!curve) throw new Error('Cannot route the return arrow. Increase the layout gap.');
        bends.push({ id:arrow.id, type:'arrow', props:{bend:curve.bend} });
      }
    }
    paths.push(curve);
  }
  const left = Math.min(originX, ...paths.map(r => r.left));
  const top = Math.min(originY, ...paths.map(r => r.top));
  const right = Math.max(originX + (horizontal ? depth : span), ...paths.map(r => r.right));
  const bottom = Math.max(originY + (horizontal ? span : depth), ...paths.map(r => r.bottom));
  for (const { arrow, start, end, bend } of routes) {
    const update = { id: arrow.id, type: 'arrow', x: start.x, y: start.y,
      props: { start: { x: 0, y: 0 }, end: { x: end.x - start.x, y: end.y - start.y }, bend } };
    // Only re-route bends authored by layout. Preserve hand-drawn curves.
    if (bend || arrow.meta?.whiteboardLayoutBend) update.meta = { ...arrow.meta, whiteboardLayoutBend: bend };
    updates.push(update);
  }
  // Shift the whole drawing inside its frame, including any outward arcs.
  // Unframed layouts keep the card origin stable across repeated runs.
  if (frame) {
    for (const update of updates) {
      update.x += originX - left;
      update.y += originY - top;
    }
  }
  updates.push(...bends);
  const bounds = { x: frame ? padding : left, y: frame ? padding : top, w: right - left, h: bottom - top };
  if (frame) updates.push({ id: frame.id, type: 'frame',
    props: { w: bounds.w + 2 * padding, h: bounds.h + 2 * padding } });
  return { updates, bounds };
}
