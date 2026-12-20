// Loose tldraw arrows are a single line or circular arc. Work in parent
// coordinates, keeping both tips close enough to infer their cards next time.
const clearance = 12;
const spacing = 44;

function port(box, dx, dy, ox = 0, oy = 0) {
  const tx = dx ? (Math.sign(dx) * box.w / 2 - ox) / dx : Infinity;
  const ty = dy ? (Math.sign(dy) * box.h / 2 - oy) / dy : Infinity;
  const distance = Math.min(tx, ty) + 8;
  return { x: box.x + box.w / 2 + ox + dx * distance, y: box.y + box.h / 2 + oy + dy * distance };
}

// The bend is the signed distance from the chord midpoint to the arc.
// The visible part of the circle is on the bend side of the chord.
export function path(start, end, bend) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const side = (x, y) => dx * (y - start.y) - dy * (x - start.x);
  let left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
  let top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
  let crosses;
  if (!bend) {
    // The bounding boxes overlap. A separating line can only be the chord.
    crosses = (x, y, w, h) => Math.abs(side(x + w / 2, y + h / 2)) <=
      (Math.abs(dx) * h + Math.abs(dy) * w) / 2;
  } else {
    const radius = length ** 2 / (8 * Math.abs(bend)) + Math.abs(bend) / 2;
    const offset = (bend - Math.sign(bend) * radius) / length;
    const cx = start.x + dx / 2 - dy * offset, cy = start.y + dy / 2 + dx * offset;
    const onArc = (x, y) => side(x, y) * bend >= 0;
    if (onArc(cx - radius, cy)) left = cx - radius;
    if (onArc(cx + radius, cy)) right = cx + radius;
    if (onArc(cx, cy - radius)) top = cy - radius;
    if (onArc(cx, cy + radius)) bottom = cy + radius;

    // Test each rectangle edge against the circle, excluding the unused arc.
    function vertical(x, y, h) {
      const d = Math.sqrt(radius ** 2 - (x - cx) ** 2);
      const hit = v => v >= y && v <= y + h && onArc(x, v);
      return hit(cy - d) || hit(cy + d);
    }
    function horizontal(y, x, w) {
      const d = Math.sqrt(radius ** 2 - (y - cy) ** 2);
      const hit = u => u >= x && u <= x + w && onArc(u, y);
      return hit(cx - d) || hit(cx + d);
    }
    crosses = (x, y, w, h) => vertical(x, y, h) || vertical(x + w, y, h) ||
      horizontal(y, x, w) || horizontal(y + h, x, w);
  }
  function hits(box, margin) {
    const x = box.x - margin, y = box.y - margin, w = box.w + 2 * margin, h = box.h + 2 * margin;
    if (right < x || left > x + w || bottom < y || top > y + h) return false;
    return (start.x >= x && start.x <= x + w && start.y >= y && start.y <= y + h) || crosses(x, y, w, h);
  }
  const middle = { x: start.x + dx / 2 - dy * bend / length, y: start.y + dy / 2 + dx * bend / length };
  return { start, end, bend, left, right, top, bottom, hits, middle };
}

function route({ from, to, arrow }, nodes, lane, count, used) {
  const dx = to.x + to.w / 2 - from.x - from.w / 2;
  const dy = to.y + to.h / 2 - from.y - from.h / 2;
  const length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length;
  const room = Math.min(uy ? Math.min(from.w, to.w) / Math.abs(uy) : Infinity,
    ux ? Math.min(from.h, to.h) / Math.abs(ux) : Infinity) * 0.4;
  const shift = lane * Math.min(spacing, 2 * room / Math.max(1, count - 1));
  const minBend = 8 * arrow.props.scale; // tldraw renders smaller bends as lines.
  function clear(candidate) {
    const { x, y } = candidate.middle;
    if (used.some(p => Math.hypot(x - p.x, y - p.y) < spacing * 0.75)) return false;
    return !nodes.some(n => candidate.hits(n, n === from || n === to ? 3 : clearance));
  }
  function across(offset, bend) {
    const x = -uy * offset, y = ux * offset;
    return path(port(from, ux, uy, x, y), port(to, -ux, -uy, x, y), bend);
  }
  const extra = lane * spacing - shift;
  const direct = across(shift, Math.abs(extra) >= minBend ? extra : 0);
  if (clear(direct)) return direct;

  // On a steep branch the center line may cut through a sibling in the
  // same layer. Try the corners facing the gap between layers.
  const corners = box => [-1, 1].flatMap(x => [-1, 1].map(y => ({
    x: box.x + (x > 0 ? box.w + 6 : -6),
    y: box.y + (y > 0 ? box.h + 6 : -6),
  })));
  const targets = corners(to);
  const pairs = corners(from).flatMap(a => targets.map(b => ({
    a, b, distance: Math.hypot(b.x - a.x, b.y - a.y),
  }))).sort((a, b) => a.distance - b.distance);
  for (const { a, b } of pairs) {
    const line = path(a, b, 0);
    if (clear(line)) return line;
  }

  // Try the outer sides first so a link skipping a layer doesn't share
  // its tips with the straight links to and from that layer.
  const sides = lane ? [Math.sign(lane), -Math.sign(lane)] : [-1, 1];
  const limit = Math.max(length, ...nodes.map(n => Math.max(n.w, n.h)));
  for (let bend = Math.max(minBend, 32); bend <= limit * 1.25; bend += Math.max(16, Math.ceil(bend / 5))) {
    for (const sign of sides) {
      const start = port(from, -uy * sign, ux * sign);
      const end = port(to, -uy * sign, ux * sign);
      const outside = path(start, end, sign * bend);
      if (clear(outside)) return outside;
      const arc = across(sign * room, sign * bend);
      if (clear(arc)) return arc;
    }
    for (const { a, b } of pairs) {
      for (const sign of sides) {
        const arc = path(a, b, sign * bend);
        if (clear(arc)) return arc;
      }
    }
  }
  throw new Error('Cannot route ' + arrow.id + ' around the selected shapes. Increase the gap or bind its endpoints.');
}

export function routeConnectors(nodes, edges) {
  // Opposite directions share the same lanes. Reserve the center for any
  // fully bound connector, whose geometry remains under tldraw's control.
  const pairs = new Map();
  for (const edge of edges) {
    const key = JSON.stringify([edge.from.shape.id, edge.to.shape.id].sort());
    if (!pairs.has(key)) pairs.set(key, { loose: [], bound: false });
    const pair = pairs.get(key);
    if (edge.bound) pair.bound = true;
    else pair.loose.push(edge);
  }
  const routes = [];
  for (const { loose, bound } of pairs.values()) {
    const used = [];
    const count = loose.length + (bound && loose.length % 2 ? 1 : 0);
    for (const [i, edge] of loose.entries()) {
      let lane = i - (count - 1) / 2;
      if (bound && lane >= 0 && count % 2) lane++;
      if (edge.from !== loose[0].from) lane = -lane;
      const result = route(edge, nodes, lane, count, used);
      used.push(result.middle);
      routes.push({ arrow: edge.arrow, ...result });
    }
  }
  return routes;
}
