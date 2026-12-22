import { isEqual } from '@tldraw/utils';
import { label } from '../shared/selection.mjs';
import { Source } from './code.jsx';
import { useLayoutEffect } from 'react';
import { Box, useValue } from 'tldraw';
import { focusFrame } from './focus.js';

// Preview rectangles are viewport overlays only. Never insert temporary
// records in the document, even while the user pans or zooms.
export function RepairPreview({editor, plan, board, blocked, dismiss, onRollback, onError}) {
  const pageId = useValue('preview page', () => editor.getCurrentPageId(), [editor]);
  const content = !!plan.moves[0]?.card;
  const dark = useValue('preview theme', () => editor.user.getIsDarkMode(), [editor]);
  const {rectangles, offscreen, zoom} = useValue('preview geometry', () => {
    const zoom = editor.getZoomLevel();
    const viewport = editor.getViewportScreenBounds();
    const rectangles = plan.moves.map(move => {
      const {x,y} = editor.pageToViewport(move);
      return {id:move.id, left:x, top:y, width:move.w*zoom, height:move.h*zoom};
    });
    const offscreen = rectangles.filter(r => r.left >= viewport.w || r.top >= viewport.h ||
      r.left + r.width <= 0 || r.top + r.height <= 0).length;
    return {rectangles, offscreen, zoom};
  }, [editor,plan]);
  const valid = !blocked && plan.editor === editor && plan.boardId === board.boardId &&
    plan.revision === board.revision && pageId === plan.pageId;
  useLayoutEffect(() => {
    if (valid && content) {
      const originals = [];
      for (const m of plan.moves) {
        if (m.kind !== 'Move') continue;
        const el = editor.getContainer().querySelector('.tl-shape[data-shape-id="'+CSS.escape(m.id)+'"]');
        if (el) {
          el.classList.add('preview-origin');
          originals.push(el);
        }
      }
      return () => originals.forEach(el=>el.classList.remove('preview-origin'));
    }
    if (!valid) {
      dismiss();
      onError((content?'Content':'Repair')+' preview closed because the board, connection or page changed. Request a new preview.');
    }
  }, [valid,plan]);
  if (!valid) return null;

  function apply() {
    try {
      plan.check();
      if (editor.getCurrentPageId() !== plan.pageId) throw new Error('Return to the original page.');
      // check() established a clean panel. Only release its draft guard
      // after a failed Apply if the entire document was restored.
      const before = editor.store.serialize('document');
      const mark = editor.markHistoryStoppingPoint('Apply whiteboard preview');
      try {
        editor.run(() => {
          if (content) {
            const updates = plan.moves.filter(m=>m.kind!=='Add').map(m=>m.card);
            const additions = plan.moves.filter(m=>m.kind==='Add').map(m=>m.card);
            if (updates.length) editor.updateShapes(updates);
            if (additions.length) editor.createShapes(additions);
            // Native label hooks may size against the old height or reset
            // a saved growY. Reapply preflighted dimensions after the text
            // has settled, within the same undo step.
            const sizes = [];
            for (const {card} of plan.moves) {
              const actual = editor.getShape(card.id)?.props;
              if (!actual || card.type === 'frame') continue;
              const {w,h,growY} = card.props;
              if (actual.h !== h || actual.w !== w || actual.growY !== growY) {
                sizes.push({id:card.id, type:card.type, props:card.type === 'note' ? {growY} : {w,h,growY}});
              }
            }
            if (sizes.length) editor.updateShapes(sizes);
          } else {
            editor.updateShapes(plan.moves.map(({id,x,y,w,h}) => ({id,type:'frame',x,y,props:{w,h}})));
          }
        });
        // tldraw treats an exception inside editor.run as a crash. Verify
        // after the batch settles, while we can still undo it synchronously.
        if (content) {
          for (const {card} of plan.moves) {
            const s = editor.getShape(card.id);
            if (!s || s.parentId!==card.parentId || s.x!==card.x || s.y!==card.y ||
                s.props.w!==card.props.w || s.props.h!==card.props.h || s.props.growY!==card.props.growY) {
              throw new Error('The editor could not reproduce the preview geometry.');
            }
          }
        }
      } catch (error) {
        editor.bailToMark(mark);
        if (isEqual(before,editor.store.serialize('document'))) onRollback();
        throw error;
      }
      dismiss();
    } catch (error) {
      dismiss();
      onError('Preview cancelled. ' + error.message);
    }
  }

  return <>
    <div className="repair-layer" aria-hidden="true">
      {rectangles.map(({id,...style},i) => {
        const {card,kind,w,h} = plan.moves[i];
        if (!card || kind==='Grow') return <div key={id} style={style}/>;
        const isCode = !!card.meta.whiteboardCode;
        return <div key={id} className="proposal" data-kind={kind} style={style}>
          <span className="proposal-label">{kind}{kind==='Edit' && !isCode ? ' · '+card.props.color : ''}</span>
          <span className="proposal-body" style={{width:w,height:h,transform:'scale('+zoom+')',
              fontSize:({s:18,m:24,l:36,xl:44})[card.props.size],padding:isCode?0:16}}>
            {isCode ? <Source shape={card} dark={dark}/> : label(card)}
          </span>
        </div>;
      })}
    </div>
    <div className="notice repair-bar">
      <span>Preview · {rectangles.length} {content ? (rectangles.length===1?'change':'changes') : (rectangles.length===1?'frame':'frames')}</span>
      {offscreen > 0 && <button onClick={() => {
        try { focusFrame(editor, Box.Common(plan.moves.map(m => Box.From(m)))); }
        catch (error) { onError(error.message); }
      }}>Show {offscreen} offscreen</button>}
      <button onClick={dismiss}>Dismiss</button>
      <button className="apply" onClick={apply}>Apply locally</button>
    </div>
  </>;
}
