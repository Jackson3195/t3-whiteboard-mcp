// Preserve edge order for branches and entry points into closed loops.
// Only DFS back edges are excluded from ranking. Every edge is still drawn.
export function layers(cards, edges) {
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
