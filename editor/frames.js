import { frameGap } from '../shared/frame-spacing.mjs';
import { CodeGeoUtil } from './code.jsx';
import { focusFrame } from './focus.js';
import { measureText } from '../shared/measure-text.mjs';
import { FrameShapeUtil } from 'tldraw';
import { loadLayoutFonts, measureShape } from './layout.js';

export const shapeUtils = [FrameShapeUtil.configure({ showColors: true }), CodeGeoUtil];

// A revision notification and the next camera command can arrive in the same
// tick. Join the normal React sync path instead of loading a second snapshot.
export function frameCommands() {
  let current;
  let rendered = Promise.withResolvers();

  function update(state) {
    current = state;
    rendered.resolve();
    rendered = Promise.withResolvers();
  }

  async function execute(msg, connected) {
    const { boardId, pageId, revision, deadline } = msg;
    function check(applying = false) {
      if (!connected() || (!applying && Date.now() >= deadline)) throw new Error('Panel command expired.');
      const { board, editor, dirty, busy, newer, changes, cleanAt, remote } = current ?? {};
      if (!editor || busy || editor.getEditingShapeId() || editor.inputs.getIsPointing()) {
        throw new Error('Panel busy. Finish editing or dragging first.');
      }
      if (dirty || changes.current !== cleanAt.current) throw new Error('Panel has unsaved edits.');
      if (board.boardId !== boardId || board.revision > revision || remote > revision || newer) {
        throw new Error('Panel is stale or displaying a different board.');
      }
      return editor;
    }

    check();
    if (current.board.revision < revision) current.setRemote(old => Math.max(old, revision));
    while (current.board.revision < revision) {
      const changed = rendered.promise;
      let timer;
      try {
        await Promise.race([changed, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Panel sync timed out.')), deadline - Date.now());
        })]);
      } finally { clearTimeout(timer); }
      check();
    }

    const editor = check();
    if (msg.command === 'previewRepair' || msg.command === 'previewContent') {
      if (editor.getCurrentPageId() !== pageId) throw new Error('Open the page to preview its frames.');
      const verify = () => {
        if (check(true) !== editor || current.board.revision !== revision ||
            msg.moves.some(({id,kind,card}) => {
              const shape = editor.getShape(id);
              if (!card || kind === 'Grow') return shape?.parentId !== pageId;
              return editor.getShape(card.parentId)?.parentId !== pageId ||
                (kind === 'Add' ? !!shape : shape?.parentId !== card.parentId);
            })) {
          throw new Error('The board changed. Request a new preview.');
        }
      };
      verify();
      current.setPreview({editor, boardId, revision, pageId, moves:msg.moves, check:verify});
      return true;
    }
    if (msg.command === 'measureText') {
      const result = await measureText({ requests: msg.requests, font: LOCAL_FILES['./fonts/IBMPlexSans-Medium.woff2'] });
      if (check() !== editor || current.board.revision !== revision) throw new Error('Drawing changed during measurement.');
      return result;
    }
    if (msg.command === 'pageBottom') {
      const ids = editor.getSortedChildIdsForParent(pageId);
      await loadLayoutFonts(editor, ids);
      if (check() !== editor || current.board.revision !== revision) throw new Error('Drawing changed during measurement.');
      let bottom = -frameGap;
      for (const id of ids) {
        const bounds = editor.getShapePageBounds(id);
        if (!bounds) throw new Error('Unable to measure page content. Supply x and y.');
        bottom = Math.max(bottom, bounds.maxY);
      }
      return bottom;
    }
    if (msg.command === 'focus') {
      const frame = editor.getShape(msg.frameId);
      const viewport = editor.getViewportScreenBounds();
      if (!viewport.w || !viewport.h) throw new Error('Panel viewport is empty.');
      if (frame?.type !== 'frame' || editor.getAncestorPageId(frame) !== pageId) {
        throw new Error('Frame not found on this page.');
      }
      const bounds = editor.getShapePageBounds(frame);
      if (!bounds) throw new Error('Frame bounds unavailable.');
      if (editor.getCurrentPageId() !== pageId) editor.setCurrentPage(pageId);
      focusFrame(editor, bounds);
      return;
    }

    if (!['measure', 'layout'].includes(msg.command)) throw new Error('Unknown panel command.');
    await loadLayoutFonts(editor, msg.shapeIds);
    if (check() !== editor || current.board.revision !== revision) throw new Error('Drawing changed during measurement.');
    const result = {};
    for (const id of msg.shapeIds) {
      const shape = editor.getShape(id);
      if (shape?.parentId !== msg.parentId || editor.getAncestorPageId(shape) !== pageId) {
        throw new Error('Shape moved or missing: ' + id);
      }
      result[id] = measureShape(editor, shape, msg.command === 'layout');
    }
    return result;
  }

  return { update, execute };
}
