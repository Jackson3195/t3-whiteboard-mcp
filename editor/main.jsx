import { rememberCamera } from './focus.js';
import { RepairPreview } from './RepairPreview.jsx';
import { Presence } from './Presence.jsx';
import { addCode } from './code.jsx';
import { selectionContext } from '../shared/selection.mjs';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Tldraw, getSnapshot, react } from 'tldraw';
import { getAssetUrls } from '@tldraw/assets/selfHosted.js';
import { Crosshair, Eye, EyeOff, CodeXml, ArrowDownToLine, ArrowDown, ArrowRight, Columns3, LayoutGrid, Rows3, TableRowsSplit, Check, ChevronDown, Copy, Expand, History, Minimize, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { shapeUtils } from './frames.js';
import { arrangeSelection } from './layout.js';
import { app, inPanel, boardAssets, call, exportImage, saveDocument, unpack } from './bridge.js';
import 'tldraw/tldraw.css';
import './style.css';

const assetUrls = getAssetUrls((path) => LOCAL_FILES[path] ?? '');
const components = { DebugPanel: null, DebugMenu: null, HelpMenu: null };
const layoutOptions = [
  ['row', 'Single row', Columns3], ['column', 'Single column', Rows3],
  ['rows', 'Align existing rows', TableRowsSplit],
  ['flow-right', 'Flow right', ArrowRight], ['flow-down', 'Flow down', ArrowDown],
];
const root = createRoot(document.getElementById('root'));

function Icon({ title, children, ...props }) {
  return <button aria-label={title} title={title} {...props}>{children}</button>;
}

function Workspace({ initial }) {
  const [context, setContext] = useState(app.getHostContext() ?? {});
  const [board, setBoard] = useState();
  const [showActivity, setShowActivity] = useState(true);
  const [preview, setPreview] = useState(null);
  const [follow, setFollow] = useState(false);
  const [editor, setEditor] = useState();
  const [dirty, setDirty] = useState(false);
  const [newer, setNewer] = useState(false);
  const [remote, setRemote] = useState(0);
  const cleanAt = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState('');
  const [items, setItems] = useState([]);
  const [selection, setSelection] = useState([]);
  const [layoutColumns, setLayoutColumns] = useState('');
  const [draft, setDraft] = useState('');
  const changes = useRef(0);
  const mounted = useRef(0);
  const full = context.displayMode === 'fullscreen';
  const assets = useMemo(() => boardAssets(board?.boardId), [board?.boardId]);

  useLayoutEffect(() => {
    if (inPanel) app.frames.update({ board, editor, dirty, busy, newer, changes, cleanAt, remote, setRemote, setPreview });
  });

  useEffect(() => {
    if (inPanel) app.setActivityVisible(showActivity);
  }, [showActivity]);

  useLayoutEffect(() => {
    setFollow(false);
  }, [board?.key, showActivity, context.disconnected]);

  async function run(action) {
    if (busy) return;
    setError('');
    setBusy(true);
    try { await action(); }
    catch (e) { setError(e.message || 'Could not reach the server. Try again.'); }
    finally { setBusy(false); }
  }

  async function load(boardId, revision) {
    const start = changes.current;
    const result = await call('board_read', { boardId, revision });
    if (changes.current !== start) throw new Error('The drawing changed during loading. Try again.');
    if (Object.keys(result.snapshot).length && (!result.snapshot.store || !result.snapshot.schema)) {
      throw new Error('This revision is not a tldraw document. Its saved data is unchanged.');
    }
    // Remount only for an explicit load. A successful save leaves undo intact.
    cleanAt.current = changes.current;
    // A history restore replaces the editor without triggering its change
    // interceptor. Protect this draft before the remount or any queued context.
    if (revision) {
      changes.current++;
      if (inPanel) app.setUnsaved(true);
    }
    setRemote(0);
    setEditor(undefined);
    setSelection([]);
    setBoard({ ...result, revision: revision ? board.revision : result.revision, key: ++mounted.current });
    setNewer(false);
    setDirty(Boolean(revision));
    setPanel('');
  }

  useEffect(() => {
    app.onhostcontextchanged = (patch) => setContext((old) => ({ ...old, ...patch }));
    run(() => load(initial.boardId));
  }, []);

  useEffect(() => {
    if (!full) app.sendSizeChanged({ height: Math.min(580, context.containerDimensions?.maxHeight ?? 580) });
  }, [full, context.containerDimensions?.maxHeight]);

  useEffect(() => {
    editor?.user.updateUserPreferences({ colorScheme: context.theme || 'light' });
  }, [editor, context.theme]);

  useEffect(() => {
    if (!inPanel || !board) return;
    document.title = board.name + ' · Whiteboard';
    return app.watch(board.boardId, setRemote);
  }, [board?.boardId, board?.name, board?.key]);

  useEffect(() => {
    if (!inPanel || !board || !editor || busy || remote <= board.revision) return;
    if (dirty) { setNewer(true); return; }
    let cancelled = false;
    let syncing = false;
    const interacting = () => editor.inputs.getIsPointing() || editor.getEditingShapeId();
    async function sync() {
      const latest = await call('board_read', { boardId: board.boardId });
      if (cancelled) return;
      if (changes.current !== cleanAt.current) {
        setNewer(true);
        return;
      }
      // A gesture may have started while the read was in flight.
      if (interacting()) return;
      const { store } = editor;
      const incoming = store.migrateSnapshot(latest.snapshot).store;
      const current = store.serialize('document');
      // tldraw immediately recreates its local user record if removed, which
      // would flag an otherwise clean remote change as an unsaved drawing.
      const removed = Object.keys(current).filter(id => current[id].typeName !== 'user' && !Object.hasOwn(incoming, id));
      const updated = Object.values(incoming).filter(record =>
        JSON.stringify(current[record.id]) !== JSON.stringify(record));
      const wasEmpty = !editor.getCurrentPageShapeIds().size;
      store.mergeRemoteChanges(() => {
        store.put(updated);
        store.remove(removed);
      });
      if (wasEmpty && editor.getCurrentPageShapeIds().size) {
        editor.zoomToFit();
        rememberCamera(editor);
      }
      // The snapshot prop initializes the editor. Changing its identity here
      // remounts tldraw and discards the current camera and undo history.
      setBoard({ ...board, name: latest.name, revision: latest.revision });
      setNewer(false);
    }
    // Observe tldraw's interaction state only while a remote revision is pending.
    const stop = react('whiteboard sync when idle', () => {
      if (interacting() || syncing) return;
      syncing = true;
      sync().catch(e => {
        if (!cancelled) { setNewer(true); setError(e.message); }
      }).finally(() => { syncing = false; });
    });
    return () => { cancelled = true; stop(); };
  }, [board, editor, busy, dirty, remote]);

  useEffect(() => {
    if (!inPanel || !dirty) return;
    function warn(event) { event.preventDefault(); event.returnValue = ''; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // The inline MCP host has no push channel.
  useEffect(() => {
    if (!board || inPanel) return;
    let cancelled = false;
    async function check() {
      if (document.hidden) return;
      try {
        const { boards } = await call('board_list', {});
        const latest = boards.find((item) => item.boardId === board.boardId);
        if (!cancelled && latest?.revision > board.revision) setNewer(true);
      } catch {
        // The connector may be reconnecting. Explicit reload reports failures.
      }
    }
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [board]);

  useEffect(() => {
    if (!editor || !app.getHostCapabilities()?.updateModelContext) return;
    const timer = setTimeout(() => {
      app.updateModelContext({ structuredContent: {
        boardId: board.boardId, revision: board.revision, unsaved: dirty || changes.current !== cleanAt.current,
        ...selectionContext(selection, id => id.startsWith('shape:') ? editor.getShape(id) : undefined),
      } }).catch(() => {});
    }, inPanel ? 0 : 200);
    return () => clearTimeout(timer);
  }, [editor, selection, board, dirty]);

  function mount(ed) {
    setEditor(ed);
    if (ed.getCurrentPageShapeIds().size) ed.zoomToFit();
    // Record local changes synchronously, even between a remote read and
    // the next animation frame when ordinary store listeners would fire.
    const stopChanges = ed.store.addHistoryInterceptor(({ changes: diff }, source) => {
      if (source === 'remote' || !ed.store.filterChangesByScope(diff, 'document')) return;
      if (inPanel && changes.current === cleanAt.current) app.setUnsaved(true);
      changes.current++;
      setDirty(true);
    });
    const stopSelection = react('whiteboard selection', () => setSelection([...ed.getSelectedShapeIds()]));
    return () => { stopChanges(); stopSelection(); };
  }

  async function save() {
    const before = changes.current;
    const snapshot = getSnapshot(editor.store).document;
    const files = assets.pending(snapshot);
    const args = { boardId: board.boardId, expectedRevision: board.revision, snapshot, assets: files };
    const result = await saveDocument(args);
    assets.committed(files);
    cleanAt.current = before;
    setNewer(false);
    setBoard({ ...board, revision: result.revision });
    setDirty(changes.current !== before);
    setPanel('');
  }

  async function menu(kind, before) {
    if (panel === kind && !before) return setPanel('');
    if (dirty) throw new Error('Save first, or use Reload to discard pending changes.');
    const rows = kind === 'boards' ? (await call('board_list', {})).boards
      : (await call('board_history', { boardId: board.boardId, before })).revisions;
    setItems(before ? [...items, ...rows] : rows);
    setPanel(kind);
  }

  async function create() {
    if (dirty) throw new Error('Save this drawing before creating a board.');
    const before = changes.current;
    const created = await call('board_open_inline', { boardId: crypto.randomUUID(), name: draft.trim() });
    if (before !== changes.current) throw new Error('Board created. Save your current edits before switching.');
    await load(created.boardId);
    setDraft('');
  }

  function selectedAction(remove) {
    editor.markHistoryStoppingPoint();
    if (remove) editor.deleteShapes(selection);
    else editor.duplicateShapes(selection, { x: 24, y: 24 });
  }

  const selectedFrame = selection.length === 1 && editor?.getShape(selection[0])?.type === 'frame';
  const hasConnectors = panel === 'layout' && editor && (selectedFrame
    ? editor.getSortedChildIdsForParent(selection[0]) : selection).some(id => editor.getShape(id)?.type === 'arrow');
  async function arrange(mode) {
    await arrangeSelection(editor, mode, mode === 'grid' && layoutColumns ? Number(layoutColumns) : undefined);
    setPanel('');
  }

  const reload = () => run(() => load(board?.boardId ?? initial.boardId));
  const status = context.expired ? 'Session expired' : context.disconnected ? 'Reconnecting…' : busy ? 'Working…' : !board ? 'Not loaded' : dirty ? 'Unsaved' : 'Saved';
  return <main className="whiteboard" data-theme={context.theme}>
    <header className="bar">
      <button className="title" disabled={!board || busy} onClick={() => run(() => menu('boards'))}>
        <span>{board?.name || initial.name}</span><ChevronDown/>
      </button>
      <span role="status" className={dirty ? 'pending' : ''}>{status} {board && <small>· v{board.revision}</small>}</span>
      {newer && <button disabled={busy} onClick={() => dirty ? setPanel('discard') : reload()}>New version · Reload</button>}
      <div className="actions">
        {inPanel && <Icon title={showActivity ? 'Hide activity' : 'Show activity'}
          onClick={() => setShowActivity(value => !value)}>{showActivity ? <Eye/> : <EyeOff/>}</Icon>}
        {inPanel && showActivity && <Icon title={follow ? 'Stop following agent' : 'Follow agent'} aria-pressed={follow}
          disabled={!editor || busy || dirty || newer || context.disconnected}
          onClick={() => setFollow(value => !value)}><Crosshair/></Icon>}
        <Icon title="Insert code block" disabled={!editor || busy} onClick={() => addCode(editor)}><CodeXml/></Icon>
        <Icon title="Reload" disabled={busy} onClick={() => dirty ? setPanel('discard') : reload()}><RefreshCw/></Icon>
        <Icon title="Revision history" disabled={!board || busy} onClick={() => run(() => menu('history'))}><History/></Icon>
        <Icon title={selection.length ? 'Export selection' : 'Export PNG'} disabled={!editor || busy}
          onClick={() => run(() => exportImage(editor, board.name))}><ArrowDownToLine/></Icon>
        {context.availableDisplayModes?.includes('fullscreen') &&
          <Icon title={full ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => run(async () => {
            const { mode } = await app.requestDisplayMode({ mode: full ? 'inline' : 'fullscreen' });
            setContext((old) => ({ ...old, displayMode: mode }));
          })}>{full ? <Minimize/> : <Expand/>}</Icon>}
        <button className="primary" disabled={busy || !dirty || !editor || context.disconnected} onClick={() => run(save)}>Save</button>
      </div>
    </header>
    {inPanel && context.outdated && <div className="upgrade" role="status">
      {dirty ? 'Editor update available. Save your work first.' : 'A new whiteboard editor is available.'}
      <button disabled={!editor || busy || dirty || context.disconnected} onClick={() => {
        if (changes.current === cleanAt.current && !editor.getEditingShapeId() && !editor.inputs.getIsPointing()) {
          window.location.reload();
        } else setError('Finish editing and save before reloading.');
      }}>Reload tab</button>
    </div>}
    <div className="canvas">
      {board && <Tldraw key={board.key} shapeUtils={shapeUtils} licenseKey={TLDRAW_KEY || undefined} assetUrls={assetUrls} maxAssetSize={150 * 1024}
        components={components} assets={assets} snapshot={board.snapshot.store ? board.snapshot : undefined}
        onMount={mount} />}
      {inPanel && editor && board && <Presence key={'presence-' + board.key} app={app} editor={editor}
        board={board} visible={showActivity} blocked={dirty || busy || newer || !!preview}
        follow={follow} setFollow={setFollow} onError={setError}/>}
      {preview && editor && board && <RepairPreview editor={editor} plan={preview} board={board}
        blocked={dirty || newer || remote > board.revision || context.disconnected || context.expired}
        onRollback={() => {
          cleanAt.current = changes.current;
          setDirty(false);
          app.setUnsaved(false);
        }}
        dismiss={() => setPreview(null)} onError={setError}/>}
      {selection.length > 0 && !panel && <div className="selection">
        <span>{selection.length} selected</span>
        {(selectedFrame || selection.length > 1) &&
          <button disabled={busy} onClick={() => { setLayoutColumns(''); setPanel('layout'); }}>Layout<ChevronDown/></button>}
        <Icon title="Duplicate selection" onClick={() => selectedAction(false)}><Copy/></Icon>
        <Icon title="Delete selection" onClick={() => selectedAction(true)}><Trash2/></Icon>
      </div>}
      {panel === 'layout' ? <aside className="panel layout">
        <div className="row"><strong>{selectedFrame ? 'Arrange frame contents' : 'Arrange selection'}</strong>
          <Icon title="Close" onClick={() => setPanel('')}><X/></Icon></div>
        <p>{selectedFrame ? 'Fit the frame around its contents.' : 'Choose a layout.'} Undo with ⌘Z.</p>
        <div className="row">
          <button disabled={busy} onClick={() => run(() => arrange('grid'))}><LayoutGrid/>Grid</button>
          <label>Columns <input type="number" min="1" max="500" step="1" placeholder="Auto"
            value={layoutColumns} onChange={event => setLayoutColumns(event.target.value)}/></label>
        </div>
        {selection.length > 1 && selection.every(id => {
          const s = editor?.getShape(id);
          return s?.type === 'frame' && !s.rotation && s.parentId.startsWith('page:');
        }) && <button disabled={busy} onClick={() => run(() => arrange('space-frames'))}>
          <Rows3/>Space frames vertically
        </button>}
        <div className="layout-options">
          {layoutOptions.map(([mode, label, Glyph]) => {
            const needsArrows = mode.startsWith('flow-') && !hasConnectors;
            return <button key={mode} disabled={busy || needsArrows} title={needsArrows ? 'Include connecting arrows' : undefined}
              onClick={() => run(() => arrange(mode))}><Glyph/>{label}</button>;
          })}
        </div>
      </aside> : panel && <aside className="panel">
        <div className="row"><strong>{panel === 'boards' ? 'Boards' : panel === 'history' ? 'Revision history' : 'Discard pending changes?'}</strong>
          <Icon title="Close" onClick={() => setPanel('')}><X/></Icon></div>
        {panel === 'discard' ? <button disabled={busy} onClick={reload}>Discard and reload latest</button> :
        panel === 'boards' ? <>
          <form onSubmit={(e) => { e.preventDefault(); run(create); }}>
            <input aria-label="New board name" placeholder="New board name" maxLength={256} value={draft}
              onChange={(e) => setDraft(e.target.value)}/>
            <Icon title="Create board" disabled={busy || dirty || !draft.trim()}><Plus/></Icon>
          </form>
          {items.map((item) => <button key={item.boardId} disabled={busy || dirty}
            onClick={() => run(() => load(item.boardId))}>{item.name}{item.boardId === board.boardId && <Check/>}</button>)}
        </> : <>
          <p>Load an earlier drawing, then save it as a new revision.</p>
          {items.map((item) => <button key={item.revision} disabled={busy || dirty || item.revision === board.revision}
            onClick={() => run(() => load(board.boardId, item.revision))}>v{item.revision}
            <small>{item.savedAt && new Date(item.savedAt.replace(' ', 'T') + 'Z').toLocaleString()}</small></button>)}
          {items.length > 0 && items.length % 50 === 0 && items.at(-1).revision > 1 &&
            <button onClick={() => run(() => menu('history', items.at(-1).revision))}>Older revisions</button>}
        </>}
      </aside>}
      {context.expired && !error && <div role="alert" className="notice">Session expired. Export any unsaved work before reopening the board from chat.</div>}
      {error && <div role="alert" className="notice">{error}<Icon title="Dismiss" onClick={() => setError('')}><X/></Icon></div>}
    </div>
  </main>;
}

function failed(error) {
  root.render(<p role="alert">{error.message || 'Could not connect to T3 Code. Reopen the board.'}</p>);
}
app.ontoolresult = (result) => {
  try { root.render(<Workspace initial={unpack(result)}/>); }
  catch (error) { failed(error); }
};
app.connect().catch(failed);
