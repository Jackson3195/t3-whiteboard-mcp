import { z } from 'zod';
import { path } from '../shared/connectors.mjs';
import { problem } from './errors.mjs';

const key = z.string().min(1).max(80).regex(/^\S(?:.*\S)?$/);
const text = z.string().trim().min(1).max(2000);
const node = z.union([text, z.strictObject({ text, shape: z.enum(['rectangle', 'diamond']).optional() })]);
export const flow = z.strictObject({
  nodes: z.record(key, node).describe('Unique node IDs mapped to labels or {text,shape:"diamond"}'),
  edges: z.array(z.array(z.string().min(1).max(120)).min(2).max(3)
    .pipe(z.tuple([key, key, text.max(120).optional()]))).max(498)
    .describe('Directed edges [from, to] or [from, to, label]. Cycles and parallel edges allowed.'),
  direction: z.enum(['down', 'right']).default('down'),
});

export const center = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function labelBox(point, size, pad = 0) {
  const w = size.w + pad * 2, h = size.h + pad * 2;
  return { x: point.x - w / 2, y: point.y - h / 2, w, h };
}

// tldraw centers labels on the visible arc after clipping it to its
// endpoints. Use arc length from the chord midpoint's normal to find both
// intersections, allowing for the arrowhead gap at the destination.
export function boundLabelCenter(curve, from, to) {
  const { start, end, middle, bend } = curve;
  const dx = end.x - start.x, dy = end.y - start.y;
  const chord = Math.hypot(dx, dy), ux = dx / chord, uy = dy / chord;
  const radius = bend ? chord ** 2 / (8 * bend) + bend / 2 : Infinity;
  const half = bend ? 2 * radius * Math.atan(2 * bend / chord) : chord / 2;
  function at(distance) {
    const along = bend ? radius * Math.sin(distance / radius) : distance;
    const across = bend ? radius * (Math.cos(distance / radius) - 1) : 0;
    return { x: middle.x + ux * along - uy * across, y: middle.y + uy * along + ux * across };
  }
  function edge(card, direction) {
    const c = center(card);
    let high = half, low = 0;
    for (let i = 0; i < 16; i++) {
      const d = (low + high) / 2, p = at(direction * d);
      const x = Math.abs(p.x - c.x) * 2 / card.w, y = Math.abs(p.y - c.y) * 2 / card.h;
      if ((card.geo === 'diamond' ? x + y : Math.max(x, y)) <= 1) high = d;
      else low = d;
    }
    return direction * high;
  }
  return at((edge(from, -1) + edge(to, 1) - 12) / 2);
}

// Preserve edge order for branches and entry points into closed loops.
// Only DFS back edges are excluded from ranking. Every edge is still drawn.
function layers(cards, edges) {
  const incoming = new Set();
  for (const [from, to] of edges) {
    if (from === to || !cards.has(from) || !cards.has(to)) {
      throw new Error('Each edge must name two different nodes. Check ' + from + ' → ' + to);
    }
    cards.get(from).next.push(cards.get(to));
    incoming.add(to);
  }
  const active = new Set(), seen = new Set(), order = [];
  function visit(card) {
    if (seen.has(card)) return;
    seen.add(card);
    active.add(card);
    for (const child of card.next) {
      if (active.has(child)) continue;
      card.forward.push(child);
      visit(child);
    }
    active.delete(card);
    order.push(card);
  }
  for (const card of cards.values()) if (!incoming.has(card.key)) visit(card);
  for (const [from] of edges) visit(cards.get(from));
  for (const card of order.reverse()) {
    for (const child of card.forward) child.rank = Math.max(child.rank, card.rank + 1);
  }
  const rows = [];
  for (const card of seen) (rows[card.rank] ??= []).push(card);
  return rows;
}

function arrange(rows, right, gap) {
  const [x, y, w, h] = right ? ['y', 'x', 'h', 'w'] : ['x', 'y', 'w', 'h'];
  let top = 0;
  for (const row of rows) {
    const height = Math.max(...row.map(c => c[h]));
    // Adjacent branch labels sit about halfway to their destination.
    // Reserve twice each measured label span across that layer.
    const span = c => Math.max(c[w] + 96, c.lane);
    let left = -row.reduce((sum, c) => sum + span(c), 0) / 2;
    for (const card of row) {
      card[x] = left + (span(card) - card[w]) / 2;
      card[y] = top + (height - card[h]) / 2;
      left += span(card);
    }
    top += height + gap;
  }
}

function route(cards, edges, sizes) {
  const used = [], items = [], boxes = [...cards.values()];
  let left = Math.min(...boxes.map(c => c.x)), top = Math.min(...boxes.map(c => c.y));
  let right = Math.max(...boxes.map(c => c.x + c.w)), bottom = Math.max(...boxes.map(c => c.y + c.h));
  for (const [i, [from, to, text]] of edges.entries()) {
    const a = cards.get(from), b = cards.get(to);
    const start = center(a), end = center(b);
    let found = false;
    // tldraw trims a bound circular arc at both shapes. Keep room for
    // the resulting shift of the rendered label along the arc.
    const size = sizes[i];
    const limit = Math.max(right - left, bottom - top, 512);
    for (let step = 0; step < 128; step++) {
      const amount = Math.ceil(step / 2) * Math.max(40, limit / 48);
      const bend = step % 2 ? amount : -amount;
      const curve = path(start, end, bend);
      if (boxes.some(c => c !== a && c !== b && curve.hits(c, 18))) continue;
      const label = text ? labelBox(boundLabelCenter(curve, a, b), size, 18) : null;
      if (label && boxes.some(c => overlaps(label, c))) continue;
      if (used.some(u => (u.label && curve.hits(u.label, 4)) ||
          (label && (u.curve.hits(label, 4) || (u.label && overlaps(u.label, label)))) ||
          Math.hypot(u.curve.middle.x - curve.middle.x, u.curve.middle.y - curve.middle.y) < 32)) continue;
      used.push({ curve, label });
      items.push({ type: 'connector', from, to, text, bend });
      left = Math.min(left, curve.left, label?.x ?? Infinity);
      top = Math.min(top, curve.top, label?.y ?? Infinity);
      right = Math.max(right, curve.right, label ? label.x + label.w : -Infinity);
      bottom = Math.max(bottom, curve.bottom, label ? label.y + label.h : -Infinity);
      found = true;
      break;
    }
    if (!found) return;
  }
  return {
    frame: { w: Math.ceil(right - left) + 96, h: Math.ceil(bottom - top) + 96 },
    items: [...boxes.map(({ key, text, geo, x, y, w, h }) => ({
      type: 'box', key, text, geo, x: x - left + 48, y: y - top + 48, w, h,
      color: geo === 'diamond' ? 'violet' : 'blue',
    })), ...items],
  };
}

// A geo label wraps at its bounding box, which is too wide for the
// sloping sides. Insert paragraph breaks before measuring long questions.
// Only break at spaces, preserving existing lines and unbroken identifiers.
function wrapDecision(text) {
  return text.split('\n').map(line => {
    if (line.length <= 68) return line;
    const lines = [];
    let start = 0;
    while (line.length - start > 38) {
      let at = line.lastIndexOf(' ', start + 38);
      if (at <= start) at = line.indexOf(' ', start + 38);
      if (at < 0) break;
      lines.push(line.slice(start, at));
      start = at + 1;
    }
    lines.push(line.slice(start));
    return lines.join('\n');
  }).join('\n');
}

export async function planFlow({ nodes, edges, direction }, batch) {
  const keys = Object.keys(nodes).sort();
  if (!keys.length || keys.length + edges.length > 499) throw new Error('Provide nodes and at most 499 nodes and edges combined.');
  const cards = new Map(keys.map(key => {
    const n = nodes[key];
    const text = n.shape === 'diamond' ? wrapDecision(n.text) : n.text ?? n;
    return [key, { key, text, geo: n.shape ?? 'rectangle', next: [], forward: [], rank: 0, lane: 0 }];
  }));
  const rows = layers(cards, edges);
  const metrics = await batch([
    ...[...cards.values()].map(c => ({ text: c.text, size: 18, width: c.geo === 'diamond' ? undefined : 360 })),
    ...edges.map(e => ({ text: e[2] ?? ' ', size: 20 })),
  ]);
  for (const [i, card] of [...cards.values()].entries()) {
    const { w, h } = metrics[i];
    if (card.geo === 'diamond') {
      // The inscribed label rectangle must satisfy textW/W + textH/H < 1.
      card.w = Math.max(240, Math.ceil((w + 24) * 1.6));
      card.h = Math.max(156, (h + 24) * 3);
    } else {
      card.w = Math.max(216, Math.min(408, w + 48));
      card.h = Math.max(80, h + 48);
    }
  }
  const sizes = metrics.slice(keys.length);
  const right = direction === 'right';
  for (const [i, [from, to, text]] of edges.entries()) {
    if (!text) continue;
    const span = 2 * ((right ? sizes[i].h : sizes[i].w) + 60);
    for (const id of [from, to]) {
      const card = cards.get(id);
      if (rows[card.rank].length > 1) card.lane = Math.max(card.lane, span);
    }
  }
  const gap = Math.max(152, ...sizes.map(s => (right ? s.w : s.h) + 112));
  for (const spacing of [gap, gap * 2, gap * 4]) {
    arrange(rows, right, spacing);
    const result = route(cards, edges, sizes);
    if (result) return result;
  }
  throw problem('ROUTE_BLOCKED', 'Cannot separate all connectors and labels.',
    'Try the other direction, shorten edge labels or split the graph.');
}
