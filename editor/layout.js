import { Box } from 'tldraw';
import { planLayout } from '../shared/layout.mjs';

export async function loadLayoutFonts(editor, ids) {
  const fonts = new Set(ids.flatMap(id => editor.fonts.getShapeFontFaces(id)));
  await Promise.all([...fonts].map(font => editor.fonts.ensureFontIsLoaded(font)));
}

// A remote store merge skips tldraw's normal text sizing hooks. Ask the
// shape util for its suggested growth without writing to the live store.
export function measureShape(editor, shape, layout) {
  const vertices = editor.getShapeGeometry(shape).vertices;
  const { x, y, w, h } = Box.FromPoints(editor.getShapeLocalTransform(shape).applyToPoints(vertices));
  const result = { x, y, w, h };
  if (layout && !shape.rotation && ['geo', 'note'].includes(shape.type)) {
    const adjusted = editor.getShapeUtil(shape).onBeforeCreate(shape);
    if (adjusted?.props.growY > shape.props.growY) result.growY = Math.ceil(adjusted.props.growY);
  }
  return result;
}

export async function arrangeSelection(editor, mode, columns) {
  const selected = editor.getSelectedShapes();
  const frame = selected.length === 1 && selected[0].type === 'frame' ? selected[0] : undefined;
  const shapes = frame ? editor.getSortedChildIdsForParent(frame).map(id => editor.getShape(id)) : selected;
  if (!shapes.length || shapes.length > 500) throw new Error('Arrange between 1 and 500 shapes.');
  if (shapes.some(s => editor.isShapeOrAncestorLocked(s))) throw new Error('Unlock the selected shapes first.');
  if (editor.getShape(shapes[0].parentId)?.type === 'group') throw new Error('Select the entire group.');
  const nodes = shapes.filter(s => s.type !== 'arrow');
  const ids = nodes.map(s => s.id);
  await loadLayoutFonts(editor, ids);
  if (editor.isDisposed || editor.getEditingShapeId() || editor.inputs.getIsPointing() ||
      selected.some(s => !editor.getSelectedShapeIds().includes(s.id)) ||
      selected.length !== editor.getSelectedShapeIds().length ||
      shapes.some(s => editor.getShape(s.id) !== s) ||
      (frame && (editor.getShape(frame.id) !== frame || editor.getSortedChildIdsForParent(frame).length !== shapes.length))) {
    throw new Error('Selection changed while measuring. Try again.');
  }
  const measurements = Object.fromEntries(nodes.map(s => [s.id, measureShape(editor, s, true)]));
  const bindings = shapes.filter(s => s.type === 'arrow').flatMap(s => editor.getBindingsFromShape(s, 'arrow'));
  const { updates } = planLayout({ shapes, bindings, measurements, frame, mode, columns });
  editor.markHistoryStoppingPoint('Auto layout');
  editor.updateShapes(updates);
}
