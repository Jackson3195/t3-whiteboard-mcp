import { useLayoutEffect } from 'react';
import { Box, useValue } from 'tldraw';
import { focusFrame } from './focus.js';

// Preview rectangles are viewport overlays only. Never insert temporary
// records in the document, even while the user pans or zooms.
export function RepairPreview({editor, plan, board, blocked, dismiss, onError}) {
  const pageId = useValue('preview page', () => editor.getCurrentPageId(), [editor]);
  const {rectangles, offscreen} = useValue('preview geometry', () => {
    const zoom = editor.getZoomLevel();
    const viewport = editor.getViewportScreenBounds();
    const rectangles = plan.moves.map(move => {
      const {x,y} = editor.pageToViewport(move);
      return {id:move.id, left:x, top:y, width:move.w*zoom, height:move.h*zoom};
    });
    const offscreen = rectangles.filter(r => r.left >= viewport.w || r.top >= viewport.h ||
      r.left + r.width <= 0 || r.top + r.height <= 0).length;
    return {rectangles, offscreen};
  }, [editor,plan]);
  const valid = !blocked && plan.editor === editor && plan.boardId === board.boardId &&
    plan.revision === board.revision && pageId === plan.pageId;
  useLayoutEffect(() => {
    if (!valid) {
      dismiss();
      onError('Repair preview closed because the board, connection or page changed. Request a new preview.');
    }
  }, [valid]);
  if (!valid) return null;

  function apply() {
    try {
      plan.check();
      if (editor.getCurrentPageId() !== plan.pageId) throw new Error('Return to the original page.');
      editor.markHistoryStoppingPoint('Apply frame repair');
      editor.updateShapes(plan.moves.map(({id,x,y,w,h}) => ({id,type:'frame',x,y,props:{w,h}})));
      dismiss();
    } catch (error) {
      dismiss();
      onError('Repair cancelled. ' + error.message);
    }
  }

  return <>
    <div className="repair-layer" aria-hidden="true">
      {rectangles.map(({id,...style}) => <div key={id} style={style}/>)}
    </div>
    <div className="notice repair-bar">
      <span>Preview · {rectangles.length} {rectangles.length === 1 ? 'frame' : 'frames'}</span>
      {offscreen > 0 && <button onClick={() => {
        try { focusFrame(editor, Box.Common(plan.moves.map(m => Box.From(m)))); }
        catch (error) { onError(error.message); }
      }}>Show {offscreen} offscreen</button>}
      <button onClick={dismiss}>Dismiss</button>
      <button className="apply" onClick={apply}>Apply locally</button>
    </div>
  </>;
}
