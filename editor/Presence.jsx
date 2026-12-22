import { useLayoutEffect, useState } from 'react';
import { Box, useValue } from 'tldraw';
import { focusFrame, isAutomaticCamera } from './focus.js';

const colors = ['#6044c8', '#096ea0', '#a14b0d', '#a32a70'];
const directions = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];

function targetBounds(editor, event) {
  const page = editor.getCurrentPageId();
  if (event.zone) return event.zone.pageId === page ? Box.From(event.zone) : null;
  const rects = event.shapeIds.filter(id => editor.getAncestorPageId(id) === page)
    .map(id => editor.getShapePageBounds(id)).filter(Boolean);
  return rects.length ? Box.Common(rects) : null;
}

// Reproject on camera and shape changes. These are ordinary DOM siblings of
// the editor, never shapes, selection state or changes to the document.
function markers(editor, events, revision) {
  const { w: width, h: height } = editor.getViewportScreenBounds();
  if (!width || !height) return [];
  const zoom = editor.getZoomLevel();
  // The selection toolbar sits below the page controls in narrow sidebars.
  const minTop = width <= 530 && editor.getSelectedShapeIds().length ? 100 : 52;
  const placed = [];
  for (const event of events.slice().reverse()) {
    if (event.revision > revision) continue;
    const bounds = targetBounds(editor, event);
    if (!bounds) continue;
    const { x, y } = editor.pageToViewport(bounds);
    const w = bounds.w * zoom, h = bounds.h * zoom;
    const off = x > width || y > height || x + w < 0 || y + h < 0;
    const angle = Math.atan2(y + h/2 - height/2, x + w/2 - width/2);
    const direction = directions[(8 + Math.round(angle * 4 / Math.PI)) % 8];
    const left = off ? 10 : Math.max(6, Math.min(width - 344, x - 9));
    const offset = event.shapeIds?.some(id => editor.getShape(id)?.type === 'frame') ? 68 : 37;
    const start = Math.min(height - 36, off ? minTop : Math.max(minTop, y - offset));
    const top = [0, -38, 38, -76, 76, -114, 114].map(d => start + d)
      .find(t => t >= minTop && t <= height - 32 &&
        !placed.some(p => Math.abs(p.top - t) < 37 && Math.abs(p.left - left) < 340)) ?? start;
    const sections = new Set();
    for (const id of event.shapeIds ?? []) {
      const shape = editor.getShape(id);
      if (!shape) continue;
      const frame = shape.type === 'frame' ? shape : editor.getShape(shape.parentId);
      if (frame?.type === 'frame' && frame.props.name) sections.add(frame.props.name);
    }
    placed.push({ event, section:[...sections].join(', '), off, direction, left, top, x, y, w, h });
    if (placed.length === colors.length) break;
  }
  return placed;
}

export function Presence({ app, editor, board, visible, blocked, follow, setFollow, onError }) {
  const [events, setEvents] = useState([]);
  // Markers have independent leases. A marker becoming the last one left
  // does not imply a new request to follow it.
  const [target, setTarget] = useState(null);
  useLayoutEffect(() => {
    const live = new Map();
    function remove(actor) {
      clearTimeout(live.get(actor)?.timer);
      live.delete(actor);
      setTarget(current => current?.actor === actor ? null : current);
    }
    function reset() {
      for (const actor of live.keys()) remove(actor);
    }
    const stop = app.watchActivity(board.boardId, event => {
      if (!event) reset();
      else {
        const { actor, state, ttl } = event;
        const previous = live.get(actor);
        remove(actor);
        if (state !== 'clear' && ttl > 0) {
          const used = new Set([...live.values()].map(e => e.color));
          const color = previous?.color ?? colors.find(c => !used.has(c)) ?? colors[live.size % colors.length];
          const timer = setTimeout(() => {
            remove(actor);
            setEvents([...live.values()]);
          }, ttl);
          live.set(actor, { ...event, color, timer });
          if (state === 'working') setTarget(event);
        }
      }
      setEvents([...live.values()]);
    });
    return () => { stop(); reset(); };
  }, [app, board.boardId]);

  const items = useValue('activity targets', () => visible && events.length
    ? markers(editor, events, board.revision) : [], [editor, visible, events, board.revision]);

  function jump(event) {
    if (blocked || editor.getEditingShapeId() || editor.inputs.getIsPointing()) return;
    const bounds = targetBounds(editor, event);
    if (!bounds) return;
    try { focusFrame(editor, bounds); }
    catch (error) { onError(error.message); }
  }

  // Only a new working event can move the camera. Revisions, user saves
  // and completion flashes must never pull the user back to an old target.
  // Switch from null to the event exactly once when its saved revision
  // arrives. Subsequent revisions keep the same object identity.
  const ready = target && target.revision <= board.revision ? target : null;
  useLayoutEffect(() => {
    if (!follow || !visible) return;
    if (ready) jump(ready);
    let previous = editor.getCamera();
    const page = editor.getCurrentPageId();
    return editor.store.listen(() => {
      const now = editor.getCamera();
      const moved = now.x !== previous.x || now.y !== previous.y || now.z !== previous.z;
      previous = now;
      if (editor.getCurrentPageId() !== page || (moved && !isAutomaticCamera(editor))) setFollow(false);
    }, {scope:'session'});
  }, [editor, ready, follow, visible]);

  return <div className="presence-layer" aria-live="polite">
    {items.map(({ event, section, off, direction, left, top, x, y, w, h }) => {
      const done = event.state === 'done';
      const text = [event.agent,event.label,section].filter(Boolean).join(' · ');
      return <div key={event.actor + event.state + event.revision} data-phase={event.state}
        className={done ? 'presence-done' : ''} style={{ '--ink': done ? '#06724a' : event.color }}>
        {!off && <div className="presence-box" style={{ left: x-9, top: y-9, width: w+18, height: h+18 }}/>}
        <div className="presence-chip" style={{ left, top }} title={text}>
          {off ? direction : done ? '✓' : <i/>}
          <span className="presence-name">{event.agent}</span>·<span>{event.label}</span>{section && <span>· {section}</span>}
          {off && <button disabled={blocked} onClick={() => jump(event)}>Jump to agent</button>}
        </div>
      </div>;
    })}
  </div>;
}
