// The tldraw heading is 24 px high with a 4 px offset, scaled up to
// 3.5x in page coordinates. Reserve 98 px for it plus 62 px of clear space.
export const frameGap = 160;

// Repair an existing stack. Keep intentional large gaps and separate columns.
// Work in top-to-bottom order so each move accounts for earlier moves.
export function spaceFrames(shapes, gap = frameGap) {
  if (shapes.length < 2 || shapes.some(s => s.type !== 'frame' || s.rotation || !s.parentId.startsWith('page:'))) {
    throw new Error('Select at least two unrotated frames on the same page.');
  }
  const placed = [];
  const updates = [];
  for (const shape of [...shapes].sort((a,b) => a.y - b.y || a.x - b.x)) {
    const { id, x, props: { w, h } } = shape;
    let y = shape.y;
    for (const prev of placed) {
      if (x < prev.right && x + w > prev.x) y = Math.max(y, prev.bottom + gap);
    }
    placed.push({ x, right: x + w, bottom: y + h });
    if (y !== shape.y) updates.push({ id, type: 'frame', y });
  }
  const x = Math.min(...placed.map(r => r.x));
  const y = Math.min(...shapes.map(s => s.y));
  return { updates, bounds: { x, y, w: Math.max(...placed.map(r => r.right)) - x,
    h: Math.max(...placed.map(r => r.bottom)) - y } };
}
