// A repeated run can put an insertion at either end. Compute both minimal
// changed intervals and only keep marks whose destinations agree.
function intervals(a, b) {
  const limit = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < limit && a[head] === b[head]) head++;
  while (tail < limit && a[a.length-1-tail] === b[b.length-1-tail]) tail++;
  return [[head, Math.min(tail, limit-head)], [Math.min(head, limit-tail), tail]];
}

function uniqueLines(lines) {
  const index = new Map();
  lines.forEach((line, i) => index.set(line, index.has(line) ? null : i+1));
  return index;
}

// A literal replacement gives us the precise affected range, even when
// identical statements appear elsewhere. Offsets index the original UTF-16.
function exactMaps(source, delta, {find, replacement}) {
  const at = source.indexOf(find);
  const starts = [0];
  for (let i=0; i<source.length; i++) if (source[i] === '\n') starts.push(i+1);
  return intervals(find,replacement).map(([head,tail]) => {
    const left = at+head, right = at+find.length-tail;
    const removed = source.slice(left,right);
    const inserted = replacement.slice(head,replacement.length-tail);
    const inline = !removed.includes('\n') && !inserted.includes('\n');
    const boundary = inserted ? inserted.endsWith('\n') : left === 0 || source[left-1] === '\n';
    return line => {
      const start = starts[line-1], end = (starts[line] ?? source.length+1)-1;
      if (start > right || (start === right && boundary)) return line+delta;
      if (end < left || (end === left && left === right && /^\r?\n/.test(inserted))) return line;
      return inline ? line : null;
    };
  });
}

export function mapHighlights(before, after, marks, replace) {
  const a = before.split(/\r?\n/), b = after.split(/\r?\n/);
  const delta = b.length-a.length;
  const old = uniqueLines(a), next = uniqueLines(b);
  const maps = replace ? exactMaps(before,delta,replace) : intervals(a,b).map(([head,tail]) => line => {
    if (line <= head) return line;
    if (line > a.length-tail) return line+delta;
    // A single edited line retains its identity even if a partial keystroke
    // makes it empty or identical to another line.
    if (!delta && head+tail === a.length-1) return line;
    const text = a[line-1];
    if (text.trim() && old.get(text) === line && next.get(text)) return next.get(text);
    // Ordinary renames can keep their line. Never guess on a reorder.
    if (!delta && !next.has(text) && !old.has(b[line-1])) return line;
    return null;
  });
  const lines = new Set();
  let lost = false;
  for (const n of new Set(marks)) {
    if (n < 1 || n > a.length) { lost = true; continue; }
    // A full-source append has always kept existing line numbers.
    const [x,y] = !replace && after.startsWith(before) ? [n,n] : maps.map(f=>f(n));
    if (!x || x !== y || x > b.length || lines.has(x)) lost = true;
    else lines.add(x);
  }
  return {lines:[...lines].sort((x,y)=>x-y),lost};
}
