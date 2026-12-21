import { codeOptions } from './code.mjs';
// Both the inline host and sidebar receive the same bounded selection payload.
export function label(shape) {
  // Keep older, partially malformed snapshots readable in compact mode.
  function plain(node, depth = 0) {
    if (!node || depth > 128) return '';
    if (typeof node.text === 'string') return node.text;
    if (node.type === 'hardBreak') return '\n';
    if (!Array.isArray(node.content)) return '';
    const separator = ['paragraph', 'heading'].includes(node.type) ? '' : '\n';
    return node.content.map(child => plain(child, depth + 1)).join(separator);
  }
  return plain(shape.props?.richText);
}

export function selectionContext(ids, getShape) {
  const count = ids.length;
  const overflow = count > 500;
  // Never represent an oversized selection by a writable subset.
  const selection = count <= 10 ? ids.map(id => {
    const shape = getShape(id);
    if (!shape) return { id };
    let parent = getShape(shape.parentId);
    while (parent?.type === 'group') parent = getShape(parent.parentId);
    const key = shape.meta?.whiteboardNode;
    return { id, type: codeOptions(shape) ? 'code' : shape.type, nodeKey: typeof key === 'string' && key.length <= 80 ? key : undefined,
      text: (shape.props.name || label(shape)).slice(0, 120) || undefined,
      color: shape.props.color, parentId: shape.parentId,
      frame: parent?.type === 'frame' ? parent.props.name.slice(0, 120) : undefined };
  }) : undefined;
  return { selectedShapeIds: overflow ? [] : ids, selectionCount: count, selectionOverflow: overflow, selection };
}
