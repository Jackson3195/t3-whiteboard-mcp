import { codeOptions } from '../shared/code.mjs';
import { label } from '../shared/selection.mjs';
import { indexDocument } from './document.mjs';
import { problem } from './errors.mjs';

function unsupported(message) {
  throw problem('UNSUPPORTED_GRAPH', message, 'Omit view and use a compact frame read for shape and binding details.');
}

// Return only references accepted by the patch resolver. Never guess at an
// endpoint from geometry or collapse parallel arrows with the same caption.
export function readGraph({ boardId, revision, snapshot }, frameId) {
  const doc = indexDocument(snapshot);
  const frame = doc.frame(frameId);
  const children = doc.children(frameId);
  const inside = new Set(children.map(s => s.id));
  let patchable = true;
  const annotations = [], cards = [], arrows = [];
  const counts = new Map();
  for (const s of children) {
    if (codeOptions(s) || ['text', 'note'].includes(s.type)) {
      if (s.type === 'text' || s.rotation) patchable = false;
      annotations.push([s.id, codeOptions(s) ? 'code' : s.type]);
    } else if (s.type === 'geo' && ['rectangle', 'diamond'].includes(s.props.geo) && !s.rotation) {
      cards.push(s);
      const key = s.meta.whiteboardNode;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    } else if (s.type === 'arrow' && s.props.kind === 'arc' && !s.rotation) {
      arrows.push(s);
    } else unsupported('Graph views require a flat frame of unrotated flow cards and bound arrows.');
  }
  const refs = new Map(cards.map(s => {
    const key = s.meta.whiteboardNode;
    const unique = typeof key === 'string' && key.trim() === key && key.length > 0 && key.length <= 80 &&
      !key.startsWith('shape:') && counts.get(key) === 1 && key !== '__proto__';
    return [s.id, unique ? key : s.id];
  }));
  if (cards.some(s => refs.has(s.meta.whiteboardNode))) unsupported('A node key shadows a shape ID.');
  const terminals = new Map(arrows.map(s => [s.id, {}]));
  for (const b of doc.bindings) {
    if (!inside.has(b.fromId) && !inside.has(b.toId)) continue;
    if (!terminals.has(b.fromId) || !refs.has(b.toId)) unsupported('An arrow crosses the frame or targets an annotation.');
    terminals.get(b.fromId)[b.props.terminal] = refs.get(b.toId);
  }
  const edges = arrows.map(s => {
    const { start, end } = terminals.get(s.id);
    if (!start || !end || start === end) unsupported('Each edge needs two different bound cards.');
    return [start, end, label(s), s.id];
  });
  const nodes = Object.fromEntries(cards.map(s => [refs.get(s.id), s.props.geo === 'diamond'
    ? { text: label(s), shape: 'diamond' } : label(s)]));
  const locked = children.filter(s => doc.locations.get(s.id).locked).map(s => refs.get(s.id) ?? s.id);
  // The creation direction can be stale after manual edits or re-layout.
  return { boardId, revision, frameId, name: frame.props.name, nodes, edges,
    ...(locked.length && { locked }), ...(annotations.length && { annotations, patchable }) };
}
