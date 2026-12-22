import { draw } from '../server/draw.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { session } from '../server/session.mjs';
import { BoardStore } from '../server/store.mjs';

const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

test('offline editor in a sandboxed MCP host', { timeout: 45000 }, async (t) => {
  const dir = mkdtempSync('/tmp/whiteboards-editor-');
  const store = new BoardStore(dir);
  const server = session(store);
  t.after(async () => { await server.close(); store.close(); rmSync(dir, { recursive: true }); });
  await server.handle(JSON.stringify({ threadId: 'sandbox' }));
  let id = 0;
  async function rpc(method, params) {
    const reply = JSON.parse(await server.handle(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })));
    assert.ifError(reply.error);
    return reply.result;
  }
  const opened = await rpc('tools/call', { name: 'board_open_inline', arguments: {} });
  const { contents: [resource] } = await rpc('resources/read', { uri: 'ui://whiteboards/editor.html' });
  const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync(brave) ? brave : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5500);
  const errors = [], requests = [], writes = [], downloads = [], contexts = [];
  const downloaded = Promise.withResolvers();
  page.on('pageerror', (error) => { errors.push(error); console.error(error); });
  page.on('console', (msg) => { if (msg.type() === 'error') console.error(msg.text().slice(0, 500)); });
  await page.route('**/*', (route) => {
    if (route.request().url() === 'https://localhost/') {
      return route.fulfill({ contentType: 'text/html', body: '<iframe sandbox="allow-scripts allow-forms" allow="fullscreen" width="920" height="580"></iframe>' });
    }
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('https://localhost/');
  await page.context().setOffline(true);
  let declined = false;
  await page.exposeFunction('host', async (message) => {
    const { method, params } = message;
    assert.ok(Buffer.byteLength(JSON.stringify(message)) <= 262144);
    if (method === 'tools/call') {
      if (params.name === 'board_update') {
        writes.push(params.arguments);
        if (declined) return { isError: true, content: [{ type: 'text', text: 'Save declined' }] };
      }
      return rpc(method, params);
    }
    if (method === 'ui/download-file') {
      downloads.push(params.contents[0].resource);
      downloaded.resolve();
    }
    if (method === 'ui/update-model-context') contexts.push(params.structuredContent);
    if (method === 'ui/request-display-mode') return { mode: params.mode };
    if (method === 'ui/initialize') return {
      protocolVersion: params.protocolVersion, hostInfo: { name: 'test', version: '1' },
      hostCapabilities: { serverTools: {}, updateModelContext: {}, downloadFile: {} },
      hostContext: { theme: 'light', displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] },
    };
    return {};
  });
  await page.evaluate(({ doc, opened }) => {
    const frame = document.querySelector('iframe');
    window.addEventListener('message', async ({ data, source }) => {
      if (source !== frame.contentWindow) return;
      const send = (msg) => source.postMessage({ jsonrpc: '2.0', ...msg }, '*');
      if (data.method === 'ui/notifications/initialized') {
        send({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
        send({ method: 'ui/notifications/tool-result', params: opened });
      }
      if (data.method === 'ui/request-display-mode') frame.height = data.params.mode === 'fullscreen' ? 690 : 580;
      if (data.id !== undefined) send({ id: data.id, result: await window.host(data) });
    });
    frame.srcdoc = doc;
  }, { doc: resource.text.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`), opened });
  const frame = page.frameLocator('iframe');
  const button = (name) => frame.getByRole('button', { name, exact: true });
  try {
    await frame.locator('.tl-canvas').first().waitFor();
    await button('Fullscreen').click();
    await button('Exit fullscreen').waitFor();
    assert.equal((await frame.locator('main').boundingBox()).height, 690);
    await button('Exit fullscreen').click();
    await page.mouse.click(390, 300);
    await page.keyboard.press('r');
    await page.mouse.move(340, 260);
    await page.mouse.down();
    await page.mouse.move(520, 390, { steps: 10 });
    await page.mouse.up();
    await frame.getByText('Unsaved', { exact: false }).first().waitFor();
    await button('Duplicate selection').click();
    await page.keyboard.press('Meta+z');
    if (process.env.EDITOR_SCREENSHOT) await page.screenshot({ path: process.env.EDITOR_SCREENSHOT });
    assert.equal(writes.length, 0);
    declined = true;
    await button('Save').click();
    await frame.getByText('Save declined').waitFor();
    declined = false;
    await button('Save').click();
    await frame.getByText('· v2').waitFor();
    assert.equal(writes.length, 2);
    const records = Object.values(writes[1].snapshot.store);
    assert.equal(records.filter((r) => r.typeName === 'shape').length, 1);
    assert.ok(records.every((r) => !['camera', 'instance', 'instance_page_state'].includes(r.typeName)));
    await page.keyboard.press('Escape');
    await frame.locator('[aria-label^="Export "]').first().click();
    await downloaded.promise;
    assert.equal(downloads[0]?.mimeType, 'image/png');
    assert.match(downloads[0].blob, /^iVBOR/);
    await button('Revision history').click();
    await frame.getByRole('button', { name: /^v1/ }).click();
    await button('Save').click();
    await frame.getByText('· v3').waitFor();
    await button('Whiteboard').click();
    await frame.getByLabel('New board name').fill('Second');
    await button('Create board').click();
    await button('Second').waitFor();
    await button('Second').click();
    await button('Whiteboard').click();
    await frame.getByText('· v3').waitFor();
    const batch = await rpc('tools/call', { name: 'board_draw', arguments: {
      expectedRevision: 3,
      items: [
        { type: 'sequence', x: 0, y: 0, participants: ['App', 'API'], phases: [
          { name: 'Load', messages: [{ from: 'App', to: 'API', text: 'GET /tasks' }] },
        ] },
        { type: 'notes', x: 860, y: 75, rows: [['Test loading']] },
      ],
    } });
    assert.equal(batch.structuredContent?.revision, 4, batch.content[0].text);
    await button('Reload').click();
    await frame.getByText('· v4').waitFor();
    await frame.getByText('Test loading', { exact: true }).first().waitFor();
    await frame.getByText('GET /tasks', { exact: true }).first().waitFor();
    assert.ok(contexts.some(c => c.selectionCount && c.selection?.[0]?.id === c.selectedShapeIds[0]));
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.log((await frame.locator('body').innerText()).slice(0, 800));
    throw error;
  }
});

async function openPanel(t) {
  const { startPanels } = await import('../server/panel.mjs');
  const dir = mkdtempSync('/tmp/whiteboards-panel-');
  const store = new BoardStore(dir);
  let panels = await startPanels(store);
  let server = session(store, panels);
  async function restart() {
    await server.close();
    await panels.close();
    panels = await startPanels(store);
    server = session(store, panels);
    await server.handle(JSON.stringify({ threadId: 'panel' }));
  }
  t.after(async () => {
    await server.close();
    await panels.close();
    store.close();
    rmSync(dir, { recursive: true });
  });
  await server.handle(JSON.stringify({ threadId: 'panel' }));
  let id = 0;
  async function call(name, args = {}) {
    const reply = JSON.parse(await server.handle(JSON.stringify({
      jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args },
    })));
    assert.ok(!reply.result.isError, reply.result.content[0].text);
    return reply.result.structuredContent;
  }
  const { target } = await call('board_open');
  const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync(brave) ? brave : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 510, height: 760 } });
  const errors = [];
  page.on('pageerror', e => { errors.push(e); console.error(e); });
  page.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0, 2000)); });
  page.setDefaultTimeout(5000);
  const url = 'http://127.0.0.1:' + target.port + target.path;
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(url);
  await page.locator('.tl-canvas').first().waitFor();
  return { page, call, panels, url, button, errors, browser, store, restart };
}

function saveRemoteNote(store) {
  draw(store, 'panel', { boardId: 'default', expectedRevision: 3,
    items: [{ type: 'notes', x: 0, y: 450, rows: [['Keep draft']] }] });
}

test('side panel follows agent saves, retains pending edits and reconnects on refresh', { timeout: 30000 }, async t => {
  const { page, call, panels, url, button, errors, browser, store } = await openPanel(t);
  const draw = (expectedRevision, text) => call('board_draw', {
    expectedRevision, items: [{ type: 'notes', x: 0, y: 225 * (expectedRevision - 1), rows: [[text]] }],
  });
  try {
    assert.equal(new URL(page.url()).hash, '');
    await draw(1, 'Live update');
    await page.getByText('Live update', { exact: true }).first().waitFor();
    await page.getByText('· v2').waitFor();
    assert.equal(await button('Save').isDisabled(), true);
    await page.reload();
    await page.getByText('Live update', { exact: true }).first().waitFor();
    await page.mouse.click(180, 320);
    await page.keyboard.press('r');
    await page.mouse.move(130, 240);
    await page.mouse.down();
    await page.mouse.move(310, 350, { steps: 10 });
    await page.mouse.up();
    await button('Duplicate selection').waitFor();
    await button('Save').click();
    await page.getByText('· v3').waitFor();
    const deadline = Date.now() + 3000;
    while (panels.active('panel')[0]?.revision !== 3 && Date.now() < deadline) await page.waitForTimeout(20);
    const [panel] = (await call('board_list')).panels;
    assert.equal(panel.selectionCount, 1);
    assert.equal(panel.selection[0].type, 'geo');
    const selected = await call('board_read', { boardId: 'default', scope: 'selection' });
    assert.deepEqual(selected.shapes.map(s => s.id), [panel.selection[0].id]);
    await button('Duplicate selection').click();
    await page.getByText('Unsaved', { exact: false }).first().waitFor();
    await assert.rejects(draw(3, 'Keep draft'), /unsaved/);
    assert.equal(store.read('panel', 'default').revision, 3);
    // Simulate a concurrent editor save after the last server-side check.
    saveRemoteNote(store);
    await button('New version · Reload').waitFor();
    assert.equal(await page.getByText('Keep draft', { exact: true }).count(), 0);
    await button('Save').click();
    await page.getByText(/Revision conflict/).first().waitFor();
    await button('Dismiss').click();
    await button('New version · Reload').click();
    await button('Discard and reload latest').click();
    await page.getByText('· v4').waitFor();
    await page.getByText('Keep draft', { exact: true }).first().waitFor();
    assert.equal((await call('board_list')).panels.length, 1);
    assert.deepEqual(panels.active('another-thread'), []);
    const replay = await browser.newPage();
    await replay.goto(url);
    await replay.getByText(/link expired/).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
  } catch (error) {
    console.log((await page.locator('body').innerText()).slice(0, 800));
    throw error;
  }
});

function addNote(call, expectedRevision, text) {
  return call('board_draw', {
    boardId: 'default', expectedRevision,
    items: [{ type: 'notes', x: 225 * (expectedRevision - 1), y: 0, rows: [[text]] }],
  });
}

test('remote saves during a click sync on release and unblock layout without reloading', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const first = await addNote(call, 1, 'First');
  await page.getByText('· v2').waitFor();
  await page.mouse.move(130, 140);
  await page.mouse.down();
  const second = await addNote(call, 2, 'Second');
  const preview = () => call('board_layout', {
    boardId, expectedRevision: 3, mode: 'grid', dryRun: true, shapeIds: [...first.shapeIds, ...second.shapeIds],
  });
  // The panel receives the layout command after the revision notification.
  await assert.rejects(preview(), /busy/);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.getByText('· v2').isVisible());
  await page.mouse.up();
  await page.getByText('· v3').waitFor();
  assert.equal(await button('New version · Reload').count(), 0);
  assert.ok(await button('Save').isDisabled());
  assert.equal((await preview()).measurement, 'panel');
  assert.deepEqual(errors, []);
});

test('leaving a note editor resumes pending saves only if the note stayed clean', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { shapeIds } = await addNote(call, 1, 'Original');
  await page.getByText('· v2').waitFor();
  async function editDuringSave(revision) {
    const note = await page.getByText('Original', { exact: true }).first().boundingBox();
    await page.mouse.dblclick(note.x + note.width / 2, note.y + note.height / 2);
    await page.locator('[contenteditable=true]').first().waitFor();
    await addNote(call, revision, 'Remote ' + revision);
    await assert.rejects(call('board_layout', {
      boardId, expectedRevision: revision + 1, shapeIds, mode: 'row', dryRun: true,
    }), /busy/);
  }
  await editDuringSave(2);
  await page.keyboard.press('Escape');
  await page.getByText('· v3').waitFor();
  assert.ok(await button('Save').isDisabled());
  await editDuringSave(3);
  await page.keyboard.type('My draft');
  await page.keyboard.press('Escape');
  await button('New version · Reload').waitFor();
  await page.getByText(/My draft/).first().waitFor();
  assert.ok(await button('Save').isEnabled());
  assert.ok(await page.getByText('· v3').isVisible());
  assert.deepEqual(errors, []);
});

test('native frames wrap a TODO diagram and notes, focus immediately, and unwrap in place', { timeout: 30000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const saved = revision => page.getByText('· v' + revision, { exact: true }).waitFor();
  const focus = frameId => call('frame_focus', { frameId });
  const read = async () => (await call('board_read', { boardId: 'default' })).snapshot.store;
  const phases = ['Load', 'Add', 'Complete', 'Delete'].map(name => ({
    name, messages: [{ from: 'User', to: 'App', text: name + ' a task' },
      { from: 'App', to: 'User', text: 'Task list', reply: true }],
  }));
  const sequence = await call('board_draw', { expectedRevision: 1, items: [
    { type: 'sequence', participants: ['User', 'App'], x: -900, y: 80, phases },
  ] });
  const grid = await call('board_draw', { expectedRevision: 2, items: [
    { type: 'notes', x: 800, y: 100, rows: phases.map(({ name }) => [name + '\nUI', 'API', 'Test']) },
  ] });
  const original = await read();
  const diagram = await call('frame_create', {
    expectedRevision: 3, name: 'Task lifecycle', shapeIds: sequence.shapeIds, color: 'blue',
  });
  assert.equal((await focus(diagram.frameId)).revision, 4);
  await saved(4);
  const plan = await call('frame_create', {
    expectedRevision: 4, name: 'Implementation plan', shapeIds: grid.shapeIds, padding: 30, color: 'green',
  });
  assert.equal((await focus(plan.frameId)).revision, 5);
  assert.equal(plan.x, 770);
  assert.equal(plan.y, 70);
  assert.ok(plan.h >= 932 && plan.w >= 708);
  const heading = page.getByText('Implementation plan', { exact: true }).first();
  await heading.waitFor();
  assert.ok(await heading.evaluate(e => {
    const rect = e.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  }));
  assert.equal(await button('Save').isDisabled(), true);
  await page.mouse.move(250, 400);
  await page.mouse.down();
  await assert.rejects(focus(diagram.frameId), /busy/);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  const { shapeIds: [id] } = await call('board_draw', { expectedRevision: 5, frameId: plan.frameId,
    items: [{ type: 'text', x: 5, y: 5, text: 'Sprint 1' }] });
  await saved(6);
  const wrapped = await read();
  assert.equal(wrapped[id].parentId, plan.frameId);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('main[data-theme=dark]').waitFor();
  await page.reload();
  await saved(6);
  await page.locator('.tl-frame__body').first().waitFor();
  assert.equal(new Set(await page.locator('.tl-frame__body').evaluateAll(elements =>
    elements.map(e => getComputedStyle(e).stroke))).size, 2);
  await call('frame_remove', { expectedRevision: 6, frameId: plan.frameId });
  await call('frame_remove', { expectedRevision: 7, frameId: diagram.frameId });
  await saved(8);
  const restored = await read();
  for (const shapeId of [...grid.shapeIds, ...sequence.shapeIds]) {
    assert.deepEqual(restored[shapeId], { ...original[shapeId], index: restored[shapeId].index });
  }
  assert.equal(restored[id].x, plan.x + 5);
  assert.equal(await page.locator('.tl-frame__body').count(), 0);
  assert.equal(await button('Save').isDisabled(), true);
  assert.deepEqual(errors, []);
});

test('focus switches pages, drag keeps note local, and editing blocks focus and measurement', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const read = async () => (await call('board_read', { boardId })).snapshot;
  const rect = { name: 'Notes', x: 100, y: 50, w: 500, h: 400, color: 'violet' };
  const { frameId } = await call('frame_create', { ...rect, expectedRevision: 1 });
  const { shapeIds } = await call('board_draw', {
    frameId, expectedRevision: 2, items: [{ type: 'notes', x: 65, y: 70, rows: [['Edit me']] }],
  });
  const focus = () => call('frame_focus', { frameId });
  await focus();
  const heading = page.locator('.tl-frame-heading-hit-area');
  await heading.waitFor();
  const h = await heading.boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 35, h.y + h.height / 2 + 45, { steps: 12 });
  await page.mouse.up();
  await page.getByText('Unsaved', { exact: false }).first().waitFor();
  await assert.rejects(focus(), /unsaved/);
  await assert.rejects(call('frame_create', { name: 'Nested', expectedRevision: 3, shapeIds }), /unsaved/);
  await button('Save').click();
  await page.getByText('· v4').waitFor();
  const snapshot = await read();
  assert.notEqual(snapshot.store[frameId].x, rect.x);
  assert.equal(snapshot.store[shapeIds[0]].parentId, frameId);
  assert.equal(snapshot.store[shapeIds[0]].x, 65);
  assert.equal(snapshot.store[shapeIds[0]].y, 70);
  const pageId = 'page:second';
  snapshot.store[pageId] = { ...snapshot.store['page:page'], id: pageId, index: 'a2', name: 'Second' };
  await call('board_update', { boardId, snapshot, expectedRevision: 4 });
  const other = await call('frame_create', { ...rect, pageId, name: 'Page Two', expectedRevision: 5 });
  assert.equal((await call('frame_focus', { frameId: other.frameId })).pageId, pageId);
  await page.locator('.tl-frame-heading').filter({hasText:'Page Two'}).waitFor();
  await focus();
  await page.keyboard.press('Escape');
  const note = page.getByText('Edit me', { exact: true }).first();
  await note.waitFor();
  const n = await note.boundingBox();
  await page.mouse.dblclick(n.x + n.width / 2, n.y + n.height / 2);
  const editing = page.locator('[contenteditable=true]:focus');
  await editing.waitFor();
  await assert.rejects(focus(), /busy/);
  // Replace the selection in a single input event. A delayed double-click
  // selection can otherwise replace the first word mid-keystroke on CI.
  await editing.fill('Updated note');
  assert.equal(await editing.innerText(), 'Updated note');
  await page.keyboard.press('Escape');
  await button('Save').click();
  await page.getByText('· v7').waitFor();
  const after = await read();
  assert.match(JSON.stringify(after.store[shapeIds[0]].props.richText), /Updated note/);
  assert.deepEqual(errors, []);
});

test('nested rotated frames round-trip bound arrows without moving the original drawing', { timeout: 20000 }, async t => {
  const { page, call, errors, button } = await openPanel(t);
  const boardId = 'default';
  const read = async () => (await call('board_read', { boardId })).snapshot;
  const parent = await call('frame_create', { expectedRevision: 1, name: 'Parent', x: 22, y: 35, w: 660, h: 320 });
  const box = { type: 'box', w: 110, h: 76, y: 100 };
  const { shapeIds } = await call('board_draw', { frameId: parent.frameId, expectedRevision: 2, items: [
    { ...box, x: 60, text: 'From' }, { ...box, x: 370, text: 'To' },
    { type: 'arrow', x: 170, y: 138, x2: 370, y2: 138 },
  ] });
  const snapshot = await read();
  const [from, to, arrow] = shapeIds;
  snapshot.store[parent.frameId].rotation = 0.25;
  snapshot.store[from].rotation = -0.1;
  for (const [terminal, toId] of [['start', from], ['end', to]]) {
    const id = 'binding:' + terminal;
    snapshot.store[id] = { typeName: 'binding', type: 'arrow', id, fromId: arrow, toId, meta: {},
      props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } };
  }
  await call('board_update', { boardId, expectedRevision: 3, snapshot });
  const wrapped = await call('frame_create', { name: 'Flow', shapeIds, expectedRevision: 4 });
  assert.equal(wrapped.parentId, parent.frameId);
  await call('frame_focus', { frameId: wrapped.frameId });
  const label = page.getByText('From', { exact: true }).first();
  await label.waitFor();
  const before = await label.boundingBox();
  await call('frame_remove', { frameId: wrapped.frameId, expectedRevision: 5 });
  await page.getByText('· v6').waitFor();
  await page.locator('.tl-frame-heading').filter({ hasText: 'Flow' }).waitFor({ state: 'detached' });
  const after = await label.boundingBox();
  assert.ok(Math.abs(before.x - after.x) < 1 && Math.abs(before.y - after.y) < 1);
  assert.equal(await button('Save').isDisabled(), true);
  await page.reload();
  await label.waitFor();
  const restored = (await read()).store;
  assert.deepEqual(restored['binding:end'], snapshot.store['binding:end']);
  assert.deepEqual(restored['binding:start'], snapshot.store['binding:start']);
  assert.equal(restored[arrow].parentId, parent.frameId);
  assert.equal(restored[from].rotation, -0.1);
  assert.deepEqual(errors, []);
});

test('shape edits and deletions appear live and survive reload without changing the previous revision', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { frameId } = await call('frame_create', { boardId, expectedRevision: 1,
    name: 'Readiness', x: 40, y: 100, w: 520, h: 280 });
  const { shapeIds: [keep, remove] } = await call('board_draw', { boardId, frameId, expectedRevision: 2,
    items: [{ type: 'notes', x: 40, y: 40, rows: [['Planned', 'Obsolete']] }] });
  const label = text => page.getByText(text, { exact: true }).first();
  await call('frame_focus', { boardId, frameId });
  await label('Planned').waitFor();
  await label('Obsolete').waitFor();
  const updated = await call('board_edit', { boardId, expectedRevision: 3,
    changes: [{ shapeId: keep, text: 'Implemented', color: 'green' }] });
  await label('Implemented').waitFor();
  await label('Planned').waitFor({ state: 'detached' });
  assert.equal(await button('Save').isDisabled(), true);
  await call('board_delete', { boardId, expectedRevision: updated.revision, shapeIds: [remove] });
  await page.getByText('· v5').waitFor();
  await label('Obsolete').waitFor({ state: 'detached' });
  assert.equal(await button('Save').isDisabled(), true);
  await page.reload();
  await label('Implemented').waitFor();
  assert.equal(await label('Obsolete').count(), 0);
  const current = await call('board_read', { boardId, compact: true });
  const previous = await call('board_read', { boardId, compact: true, revision: 3 });
  assert.equal(current.shapes.find(s => s.id === keep).color, 'green');
  assert.equal(previous.shapes.find(s => s.id === keep).text, 'Planned');
  assert.equal(previous.shapes.find(s => s.id === remove).text, 'Obsolete');
  assert.deepEqual((await call('frame_list', { boardId })).frames[0].childIds, [keep]);
  assert.deepEqual(errors, []);
});

test('skill fits long labels before placing rows, arrows and frame edges', { timeout: 20000 }, async t => {
  const { fitRows } = await import('../skills/whiteboard-drawing/scripts/fit-rows.mjs');
  const { page, call, errors } = await openPanel(t);
  await page.setViewportSize({ width: 1230, height: 1120 });
  const input = {
    title: 'Schedule review — scenarios and decisions',
    subtitle: 'Changes from the last planning meeting',
    columns: [{ heading: 'Scenario', width: 400 }, { heading: 'Decision', width: 308, color: 'green' }],
    arrows: true,
    rows: [
      ['1. Workshop on Thursday\nThe calendar still shows the original time.\n\nThe team agreed to meet after lunch instead. Keep the existing room and send the update to everyone.', 'Change the start time to 14:00.'],
      ['2. Team lunch', 'Keep the current booking.'],
      ['3. Release review', 'Move this event to Friday.\nUpdate the invite and include the reference below.\n' + 'long_identifier_'.repeat(5)],
    ],
  };
  const { frame, items } = await fitRows(input);
  const boxes = items.filter(i => i.type === 'box');
  const arrows = items.filter(i => i.type === 'arrow');
  assert.ok(boxes[0].h > boxes[2].h && boxes[5].h > boxes[2].h);
  for (const [i, arrow] of arrows.entries()) {
    const [left, right] = boxes.slice(2 * i, 2 * i + 2);
    assert.equal(left.h, right.h);
    assert.equal(left.y, right.y);
    assert.equal(arrow.y, left.y + left.h / 2);
    assert.equal(arrow.y2, arrow.y);
    assert.ok(arrow.x > left.x + left.w && arrow.x2 < right.x);
    if (i) assert.ok(boxes[2 * i - 1].y + boxes[2 * i - 1].h < left.y);
  }
  assert.equal(boxes.at(-1).y + boxes.at(-1).h + 40, frame.h);
  const { frameId } = await call('frame_create', { name: 'Review', expectedRevision: 1, x: 120, y: 240, ...frame });
  await call('board_draw', { frameId, expectedRevision: 2, items });
  await call('frame_focus', { frameId });
  await page.getByText('3. Release review', { exact: true }).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const labels = await page.locator('.tl-shape[data-shape-type="geo"] .tl-text-content').evaluateAll(elements =>
    elements.map(element => {
      const bounds = element.closest('.tl-html-container').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return { label: element.innerText, fits: text.top >= bounds.top && text.bottom <= bounds.bottom &&
        text.left >= bounds.left && text.right <= bounds.right };
    }));
  assert.equal(labels.length, boxes.length);
  assert.deepEqual(labels.filter(label => !label.fits), []);
  assert.deepEqual(errors, []);
  if (process.env.FIT_SCREENSHOT) await page.screenshot({ path: process.env.FIT_SCREENSHOT });
});

test('MCP layout measures clipped labels, aligns existing rows and fits the frame in one save', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { frameId } = await call('frame_create', { boardId, expectedRevision: 1,
    name: 'Review', x: 200, y: 160, w: 570, h: 230 });
  const box = (x, y, text) => ({ type: 'box', x, y, w: 220, h: 60, text });
  const line = y => ({ type: 'arrow', x: 245, y, x2: 310, y2: y });
  const text = 'Review the proposed schedule.\n\nMove the workshop to the afternoon, notify all attendees and preserve the original meeting link.';
  const { shapeIds } = await call('board_draw', { boardId, frameId, expectedRevision: 2, items: [
    { type: 'text', x: 20, y: 5, text: 'Team schedule review', size: 'l' },
    box(20, 50, text), line(80), box(320, 50, 'Approve'),
    box(20, 130, 'No changes'), line(160), box(320, 130, 'Keep'),
  ] });
  await call('frame_focus', { boardId, frameId });
  const args = { boardId, frameId, expectedRevision: 3, mode: 'rows', gap: 80 };
  const dry = await call('board_layout', { ...args, dryRun: true });
  assert.equal(dry.measurement, 'panel');
  assert.equal(dry.revision, 3);
  const result = await call('board_layout', args);
  assert.equal(result.revision, 4);
  await call('frame_focus', { boardId, frameId });
  await page.getByText('· v4').waitFor();
  const read = async () => (await call('board_read', { boardId })).snapshot.store;
  const records = await read();
  const [title, left, arrow, right, bottom] = shapeIds.map(id => records[id]);
  assert.ok(left.props.h > 130);
  assert.equal(left.props.h, right.props.h);
  assert.ok(left.y > title.y + 40);
  assert.equal(arrow.y, left.y + left.props.h / 2);
  assert.equal(left.y + left.props.h + 80, bottom.y);
  assert.equal(bottom.y + bottom.props.h + 40, records[frameId].props.h);
  assert.equal(await button('Save').isDisabled(), true);
  const label = page.getByText('Review the proposed schedule.', { exact: true }).first();
  await label.waitFor();
  assert.ok(await label.evaluate(el => {
    const card = el.closest('.tl-html-container').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el.closest('.tl-text-content'));
    const text = range.getBoundingClientRect();
    return card.top < text.top && card.bottom > text.bottom;
  }));
  await call('board_layout', { ...args, expectedRevision: 4 });
  assert.deepEqual(await read(), records);
  assert.deepEqual(errors, []);
});

test('local selection layout supports undo and saves only on request', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { shapeIds } = await call('board_draw', { boardId, expectedRevision: 1, items: [
    { type: 'notes', x: 0, y: 0, rows: [['Alpha', 'Beta', 'Gamma']] },
  ] });
  await page.getByText('Alpha', { exact: true }).first().waitFor();
  const positions = () => page.locator('.tl-shape[data-shape-type="note"]').evaluateAll(elements =>
    elements.map(el => el.style.transform));
  await page.mouse.click(220, 290);
  await page.keyboard.press('Meta+a');
  await button('Layout').click();
  const before = await positions();
  assert.equal(before.length, 3);
  if (process.env.LAYOUT_SCREENSHOT) await page.screenshot({ path: process.env.LAYOUT_SCREENSHOT });
  await button('Single column').click();
  await page.getByText('Unsaved', { exact: false }).first().waitFor();
  const read = () => call('board_read', { boardId, compact: true });
  assert.equal((await read()).revision, 2);
  assert.notDeepEqual(await positions(), before);
  await page.keyboard.press('Meta+z');
  await button('Layout').click();
  assert.deepEqual(await positions(), before);
  await page.getByLabel('Columns', { exact: true }).fill('2');
  await button('Grid').click();
  await button('Save').click();
  await page.getByText('· v3').waitFor();
  const { shapes } = await read();
  assert.equal(shapes.length, 3);
  assert.deepEqual(new Set(shapes.map(s => s.id)), new Set(shapeIds));
  assert.equal(new Set(shapes.map(s => s.x)).size, 2);
  assert.equal(new Set(shapes.map(s => s.y)).size, 2);
  assert.deepEqual(errors, []);
});

test('the editor arranges a selected frame and saves its connected flow', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { frameId } = await call('frame_create', { boardId, expectedRevision: 1,
    name: 'Plan', x: 60, y: 30, w: 500, h: 200 });
  const { shapeIds: [a, arrow, b] } = await call('board_draw', { boardId, frameId, expectedRevision: 2, items: [
    { type: 'box', x: 30, y: 50, w: 120, h: 80, text: 'Start' },
    { type: 'arrow', x: 158, y: 90, x2: 292, y2: 90 },
    { type: 'box', x: 300, y: 50, w: 120, h: 80, text: 'Finish' },
  ] });
  await call('frame_focus', { frameId });
  await page.locator('.tl-frame-heading-hit-area').click();
  await button('Layout').click();
  await button('Flow down').click();
  await button('Save').click();
  await page.getByText('· v4').waitFor();
  const { snapshot: { store } } = await call('board_read', { boardId });
  assert.equal(store[a].x, store[b].x);
  assert.equal(store[frameId].props.w, 200);
  assert.equal(store[frameId].props.h, 336);
  assert.equal(store[b].y, 216);
  assert.equal(store[arrow].x, 100);
  assert.equal(store[arrow].props.end.x, 0);
  assert.equal(store[arrow].props.end.y, 80);
  for (const id of [a, b, arrow]) assert.equal(store[id].parentId, frameId);
  assert.deepEqual(errors, []);
});

test('rendered flow separates parallel arrows and curves around the middle card in both directions', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const { frameId } = await call('frame_create', { boardId, expectedRevision: 1,
    name: 'Routes', x: 0, y: 0, w: 800, h: 300 });
  const step = (x, text) => ({ type: 'box', x, y: 50, w: 120, h: 80, text });
  const link = (x, x2) => ({ type: 'arrow', x, x2, y: 90, y2: 90 });
  const { shapeIds: [, middle, , first, second, , skip] } = await call('board_draw', {
    boardId, expectedRevision: 2, frameId, items: [
      step(30, 'Start'), { ...step(300, 'Review'), h: 190 }, step(580, 'Finish'),
      link(158, 292), link(158, 292), link(428, 572), link(158, 572),
    ],
  });
  async function check(horizontal) {
    await call('frame_focus', { frameId });
    const shape = id => page.locator('.tl-shape[data-shape-id="' + id + '"]');
    const card = await shape(middle).boundingBox();
    const frame = await shape(frameId).boundingBox();
    // Sample the body in viewport pixels, including the SVG and camera transforms.
    const points = id => shape(id).locator('g[style*="clip-path"] path').first().evaluate(path => {
      const matrix = path.getScreenCTM(), length = path.getTotalLength();
      return Array.from({ length: 101 }, (_, i) => {
        const { x, y } = path.getPointAtLength(length * i / 100).matrixTransform(matrix);
        return { x, y };
      });
    });
    const a = await points(first), b = await points(second);
    const axis = horizontal ? 'y' : 'x';
    assert.ok(Math.abs(a[50][axis] - b[50][axis]) > 10);
    const arc = await points(skip);
    assert.ok(Math.abs(arc[0][axis] - arc[50][axis]) > 8);
    for (const { x, y } of arc) {
      assert.ok(x < card.x || x > card.x + card.width || y < card.y || y > card.y + card.height);
      assert.ok(x > frame.x && x < frame.x + frame.width && y > frame.y && y < frame.y + frame.height);
    }
  }
  await call('board_layout', { boardId, frameId, expectedRevision: 3, mode: 'flow-right' });
  await page.getByText('· v4').waitFor();
  await check(true);
  await page.locator('.tl-frame-heading-hit-area').click();
  await button('Layout').click();
  await button('Flow down').click();
  await button('Save').click();
  await page.getByText('· v5').waitFor();
  await page.reload();
  await page.getByText('· v5').waitFor();
  await page.locator('.tl-frame-heading-hit-area').waitFor();
  await check(false);
  const saved = async () => (await call('board_read', { boardId })).snapshot.store;
  const before = await saved();
  await call('board_layout', { boardId, frameId, expectedRevision: 5, mode: 'flow-down' });
  assert.deepEqual(await saved(), before);
  assert.deepEqual(errors, []);
});

test('a restored browser profile resumes its last board after a panel restart without tab storage', { timeout: 20000 }, async t => {
  const { page, browser, call, restart, url, button } = await openPanel(t);
  const clean = page.url();
  assert.equal(new URL(clean).hash, '');
  const boardId = 'second';
  await call('board_open', { boardId, name: 'Second board' });
  await call('board_draw', { boardId, expectedRevision: 1,
    items: [{ type: 'notes', x: 20, y: 20, rows: [['Remember this']] }] });
  await page.locator('button.title').click();
  await button('Second board').click();
  await page.getByText('Remember this', { exact: true }).first().waitFor();
  await page.waitForFunction(() => localStorage.getItem('whiteboard:' + location.pathname + ':board') === 'second');
  const storageState = await page.context().storageState();
  await page.close();
  await restart();
  const restored = await browser.newPage({ storageState });
  restored.setDefaultTimeout(5000);
  await restored.goto(clean);
  await restored.getByText('Remember this', { exact: true }).first().waitFor();
  assert.equal(restored.url(), clean);
  // A host can also restore its initial navigation with the spent ticket.
  await restored.goto('about:blank');
  await restored.goto(url);
  await restored.getByText('Remember this', { exact: true }).first().waitFor();
  assert.equal(restored.url(), clean);
  const foreign = await browser.newPage();
  await foreign.goto(clean);
  await foreign.getByText(/no saved session/).waitFor({ timeout: 5000 });
  await foreign.goto('about:blank');
  await foreign.goto(url);
  await foreign.getByText(/link expired/).waitFor({ timeout: 5000 });
  assert.equal((await call('board_list')).panels.length, 1);
});

test('a live tab reconnects after restart, retains unsaved edits and catches up on clean saves', { timeout: 20000 }, async t => {
  const { page, call, restart, button, errors } = await openPanel(t);
  const boardId = 'default';
  await page.mouse.click(180, 320);
  await page.keyboard.press('r');
  await page.mouse.click(180, 320);
  await page.getByText(/Unsaved/).first().waitFor();
  async function dirtyPanel() {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const panel = (await call('board_list')).panels?.[0];
      if (panel?.unsaved) return panel;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    }
    assert.fail('Unsaved panel context did not reach the service');
  }
  const original = await dirtyPanel();
  await restart();
  const resumed = await dirtyPanel();
  assert.notEqual(original.panelId, resumed.panelId);
  assert.equal(resumed.unsaved, true);
  assert.equal(resumed.revision, 1);
  await button('Save').click();
  await page.getByText('· v2').waitFor();
  const { snapshot } = await call('board_read', { boardId });
  assert.equal(Object.values(snapshot.store).filter(r => r.typeName === 'shape').length, 1);
  await restart();
  await addNote(call, 2, 'Back online');
  await page.getByText('· v3').waitFor();
  assert.ok(await button('Save').isDisabled());
  assert.deepEqual(errors, []);
});

test('restoring history blocks agent writes as soon as the draft appears and permits Save', { timeout: 20000 }, async t => {
  const { page, call, button, errors } = await openPanel(t);
  await addNote(call, 1, 'First');
  await page.getByText('· v2').waitFor();
  await addNote(call, 2, 'Second');
  await page.getByText('· v3').waitFor();
  await button('Revision history').click();
  // Run on the first status mutation, before the replacement editor has mounted.
  await page.exposeFunction('tryAgentDraw', async () => {
    try { await addNote(call, 3, 'Concurrent draw'); return 'accepted'; }
    catch (error) { return error.message; }
  });
  await page.evaluate(() => {
    window.restoreAttempt = new Promise(resolve => {
      const status = document.querySelector('[role=status]');
      const observer = new MutationObserver(() => {
        if (!status.textContent.includes('Unsaved')) return;
        observer.disconnect();
        resolve(window.tryAgentDraw());
      });
      observer.observe(status, { childList: true, characterData: true, subtree: true });
    });
  });
  await page.getByRole('button', { name: /^v2/ }).click();
  assert.match(await page.evaluate(() => window.restoreAttempt), /unsaved/);
  await button('Save').click();
  await page.getByText('· v4').waitFor();
  const saved = await call('board_read', { boardId: 'default', compact: true });
  assert.deepEqual(saved.shapes.map(s => s.text), ['First']);
  assert.deepEqual(errors, []);
});

test('sidebar activity survives keyed selection, edits, retries and reconnect without dirtying a drawing', async t => {
  const { page, call, button, panels, errors, store, browser } = await openPanel(t);
  const boardId = 'default';
  await page.setViewportSize({ width:360, height:780 });
  const { frameId } = await call('board_diagram', { boardId, expectedRevision:1, frame:'Login',
    diagram:{ nodes:{ a:'Start', b:'Submit' }, edges:[['a','b']] } });
  await page.getByText('· v2').waitFor();
  const chip = page.locator('.presence-chip');
  await chip.getByText(/Updated/).waitFor();
  const graph = await call('board_read',{boardId,frameId,view:'graph',activity:'Checking login'});
  assert.equal(graph.nodes.b,'Submit');
  await chip.getByText(/Checking login/).waitFor();
  const [start] = (await call('board_read',{boardId,frameId,type:'geo',search:'Start'})).shapes;
  const card = page.locator('[data-shape-id="'+start.id+'"]').first();
  const rect = await card.boundingBox();
  await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
  await button('Duplicate selection').waitFor();
  const until = Date.now()+2000;
  while (!panels.active('panel')[0]?.selection?.length && Date.now()<until) await page.waitForTimeout(20);
  assert.equal(panels.active('panel')[0].selection[0].nodeKey,'a');
  const activity = args => call('board_activity',{boardId,...args});
  await activity({state:'working',agent:'Astra',label:'Changing title',shapeIds:[start.id]});
  await chip.getByText(/Changing title/).waitFor();
  const highlight = await page.locator('.presence-box').boundingBox();
  assert(Math.abs(highlight.x - rect.x + 9)<2);
  assert.equal(await button('Save').isDisabled(),true);
  await button('Hide activity').click();
  await chip.waitFor({state:'detached'});
  await button('Show activity').click();
  await chip.waitFor();
  const rename = (expectedRevision,text) => call('board_edit',{boardId,expectedRevision,changes:[{shapeId:start.id,text}]});
  await rename(2,'Begin');
  await assert.rejects(rename(2,'Stale'),/conflict/);
  assert((await rename(3,'Begin')).unchanged);
  await rename(3,'Enter');
  await page.getByText('· v4').waitFor();
  await chip.getByText(/Changing title/).waitFor();
  await page.reload();
  await chip.getByText(/Changing title/).waitFor();
  const peer=await browser.newPage();
  peer.setDefaultTimeout(5000);
  const {target}=await call('board_open',{boardId});
  await peer.goto('http://127.0.0.1:'+target.port+target.path);
  await peer.getByText(/Changing title/).waitFor();
  await peer.close();
  await activity({state:'finish'});
  await chip.getByText(/Finished/).waitFor();
  await chip.waitFor({state:'detached'});
  assert.equal(store.read('panel',boardId).revision,4);
  assert.equal(await button('Save').isDisabled(),true);
  assert.deepEqual(errors,[]);
});

test('activity leaves the camera alone until Jump and keeps narrow undo controls usable', async t => {
  const { page, call, button, store, errors } = await openPanel(t);
  const boardId='default';
  await page.setViewportSize({width:360,height:780});
  const {shapeIds}=await call('board_draw',{expectedRevision:1,items:[{type:'box',text:'Home',x:40,y:40,w:220,h:80}]});
  await page.getByText('· v2').waitFor();
  const before=store.read('panel',boardId);
  const card=page.locator('[data-shape-id="'+shapeIds[0]+'"]').first();
  const rect=await card.boundingBox();
  const mark=details=>call('board_activity',{boardId,state:'working',label:'Preparing next step',...details});
  await mark({shapeIds});
  await page.locator('.presence-box').waitFor();
  await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
  await button('Duplicate selection').click();
  await page.getByTestId('quick-actions.undo').click();
  await page.getByTestId('quick-actions.redo').click();
  await page.getByTestId('quick-actions.delete').click();
  await page.getByTestId('quick-actions.undo').click();
  await assert.rejects(call('board_move',{boardId,expectedRevision:2,shapeIds,dx:10,dy:0}),/unsaved/);
  assert.deepEqual(store.read('panel',boardId),before);
  await button('Reload').click();
  const previous=await card.elementHandle();
  await button('Discard and reload latest').click();
  await previous.waitForElementState('hidden');
  await page.locator('.presence-box').waitFor();
  const painted=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await painted();
  const origin=await card.boundingBox();
  await mark({agent:'W'.repeat(20),zone:{pageId:'page:page',x:5000,y:4000,w:300,h:180}});
  await button('Jump to agent').waitFor();
  assert.deepEqual(await card.boundingBox(),origin);
  await page.mouse.click(origin.x+origin.width/2,origin.y+origin.height/2);
  await button('Duplicate selection').waitFor();
  for (const width of [490,360]) {
    await page.setViewportSize({width,height:780});
    await painted();
    const selection=await page.locator('.selection').boundingBox();
    const jump=await button('Jump to agent').boundingBox();
    const task=await page.getByText('Preparing next step',{exact:true}).boundingBox();
    assert(task.width>60, 'Keep the task visible with a long agent name');
    assert(jump.y >= selection.y+selection.height, 'Jump must be clear of the selection toolbar');
  }
  await button('Jump to agent').click();
  await page.locator('.presence-box').waitFor();
  await painted();
  const destination=await page.locator('.presence-box').boundingBox();
  assert(destination.x>=0 && destination.x+destination.width<=360);
  assert.notDeepEqual(await card.boundingBox(),origin);
  assert.deepEqual(store.read('panel',boardId),before);
  assert.equal(await button('Save').isDisabled(),true);
  assert.deepEqual(errors,[]);
});

test('frame spacing clears zoomed-out titles and can be undone without changing the saved page', async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const create = (revision, name, x, y) => call('frame_create', {
    boardId, expectedRevision: revision, name, x, y, w: 3000, h: 1900,
  });
  const a = await create(1, 'Extension', 12, 0);
  const b = await create(2, 'Versioned payloads', 0, 1910);
  await page.getByText('· v3').waitFor();
  await page.mouse.click(340, 400);
  await page.keyboard.press('Meta+a');
  await button('Layout').waitFor();
  const top = page.locator('[data-shape-id="'+a.frameId+'"] .tl-frame__body').first();
  const title = page.locator('.tl-frame-heading-hit-area').filter({hasText:'Versioned payloads'}).first();
  const clearance = async () => {
    const upper = await top.boundingBox();
    return (await title.boundingBox()).y - upper.y - upper.height;
  };
  const initial = await clearance();
  assert(initial < 0, 'Fixture must reproduce a title crossing the preceding frame');
  await button('Layout').click();
  await button('Space frames vertically').click();
  await page.getByText('Unsaved', {exact:false}).first().waitFor();
  assert(await clearance() > 5, 'The title needs visible clearance at overview zoom');
  assert.equal((await call('board_read',{boardId})).revision,3);
  await page.keyboard.press('Meta+z');
  await page.getByTestId('quick-actions.redo').waitFor();
  assert(Math.abs(await clearance() - initial) < 1);
  await page.getByTestId('quick-actions.redo').click();
  await button('Save').click();
  await page.getByText('· v4').waitFor();
  const saved = (await call('board_read', { boardId })).snapshot.store;
  assert.equal(saved[b.frameId].y, 2060);
  assert.equal(saved[b.frameId].x, 0);
  await page.reload();
  await title.waitFor();
  assert(await clearance() > 5, 'Saved clearance survives reload');
  assert.deepEqual(errors,[]);
});

test('v0.14 targets a read automatically, reports visibility and preserves explicit activity', async t => {
  const { page, call, button, errors } = await openPanel(t);
  const boardId = 'default';
  const {frameId,shapeIds} = await call('board_draw', {boardId, expectedRevision:1,
    frame:{name:'Review',w:500,h:220}, items:[{type:'box',x:40,y:40,w:400,h:100,text:'Check'}]});
  await page.getByText('· v2').waitFor();
  await page.reload();
  await page.getByText('· v2').waitFor();
  const status = async visible => {
    for (let i=0; i<80; i++) {
      const p = (await call('board_list')).panels?.[0];
      if (p?.activitySubscribed && p.activityVisible === visible && !p.outdated && p.editorBuild) return;
      await page.waitForTimeout(30);
    }
    assert.fail('Missing viewer subscription or visibility');
  };
  await status(true);
  const chip = page.locator('.presence-chip');
  await call('board_read',{boardId,frameId,revision:2});
  assert.equal(await chip.count(),0);
  await call('board_read',{boardId,frameId});
  await page.getByText('Reviewing section').waitFor();
  await button('Hide activity').click();
  await status(false);
  await chip.waitFor({state:'detached'});
  const task = {boardId,state:'working',label:'Checking details',shapeIds};
  assert.equal((await call('board_activity',task)).sent,1);
  await button('Show activity').click();
  await status(true);
  await call('board_read',{boardId,frameId});
  await page.getByText('Checking details').waitFor();
  await call('board_activity',{boardId,state:'clear'});
  await chip.waitFor({state:'detached'});
  await call('board_read',{boardId,shapeIds});
  await page.getByText('Reviewing section').waitFor();
  await call('board_edit',{boardId,expectedRevision:2,changes:[{shapeId:shapeIds[0],text:'Done'}]});
  await page.getByText('Updated',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('a different editor build offers tab reload and keeps it disabled during a draft', async t => {
  const { page, call, button, errors } = await openPanel(t);
  await page.addInitScript(() => {
    if (sessionStorage.testedOldBuild) return;
    sessionStorage.testedOldBuild = '1';
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return;
      document.documentElement.dataset.build = '0000000000000000';
      observer.disconnect();
    });
    observer.observe(document, {childList:true});
  });
  await page.reload();
  await page.locator('.tl-canvas').first().waitFor();
  const reload = button('Reload tab');
  await reload.waitFor();
  await page.mouse.click(180,320);
  await page.keyboard.press('r');
  await page.mouse.move(130,240);
  await page.mouse.down();
  await page.mouse.move(310,350,{steps:10});
  await page.mouse.up();
  await page.getByText(/Save your work first/).waitFor();
  assert(await reload.isDisabled());
  assert((await call('board_list')).panels[0].outdated);
  await button('Save').click();
  await page.getByText('· v2').waitFor();
  await reload.click();
  await page.getByText('· v2').waitFor();
  await reload.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});

test('v0.15 preview dismiss, stale revision, apply locally, undo and save', async t => {
  const {page,call,button,store,errors}=await openPanel(t);
  const boardId='default';
  const add=(name,y,expectedRevision)=>call('frame_create',{boardId,name,y,x:0,w:360,h:180,expectedRevision});
  const {frameId:a}=await add('Alpha',0,1);
  const {frameId:b}=await add('Beta',200,2);
  const preview=expectedRevision=>call('board_repair',{boardId,expectedRevision,frameIds:[a,b],mode:'preview'});
  const saved=()=>store.read('panel',boardId);
  const ghost=page.locator('.repair-layer > div');
  await page.getByText('· v3').waitFor();
  const before=saved();
  assert.equal((await preview(3)).moves[0].y,340);
  await ghost.waitFor();
  await button('Dismiss').click();
  await ghost.waitFor({state:'detached'});
  await preview(3);
  await call('frame_update',{boardId,expectedRevision:3,frameId:a,name:'Changed'});
  await page.getByText(/Repair preview closed/).waitFor();
  assert.equal(await ghost.count(),0);
  await button('Dismiss').click();
  await page.getByText('· v4').waitFor();
  const beta=page.locator('.tl-shape[data-shape-id="'+b+'"]').first();
  const y=async ()=>(await beta.boundingBox()).y;
  const start=await y();
  await preview(4);
  await button('Apply locally').click();
  await page.getByText(/Unsaved/).first().waitFor();
  assert((await y())>start);
  assert.equal(saved().snapshot.store[b].y,before.snapshot.store[b].y);
  await page.keyboard.press('Meta+z');
  await page.waitForTimeout(100);
  assert.equal(await y(),start);
  await page.reload();
  await page.getByText('· v4').waitFor();
  await preview(4);
  await button('Apply locally').click();
  await button('Save').click();
  await page.getByText('· v5').waitFor();
  assert.equal(saved().snapshot.store[b].y,340);
  assert.deepEqual(errors,[]);
});

test('v0.15 Follow names the target, yields to a pan and ignores later reads and saves', async t => {
  const {page,call,button,errors}=await openPanel(t);
  const boardId='default';
  const add=(name,x,expectedRevision)=>call('frame_create',{boardId,name,x,y:0,w:360,h:180,expectedRevision});
  const {frameId:a}=await add('Start',0,1);
  const {frameId:b}=await add('Delivery',6000,2);
  await page.getByText('· v3').waitFor();
  const read=frameId=>call('board_read',{boardId,frameId});
  await call('frame_focus',{boardId,frameId:a});
  await read(b);
  await button('Jump to agent').waitFor();
  await page.locator('.presence-chip').getByText(/Delivery/).waitFor();
  await button('Follow agent').click();
  await page.locator('.presence-box').waitFor();
  await page.mouse.move(240,440);
  await page.mouse.wheel(0,180);
  await button('Follow agent').waitFor();
  const pos=async()=>page.locator('.tl-shape[data-shape-id="'+b+'"]').first().boundingBox();
  const manual=await pos();
  await read(a);
  await button('Jump to agent').waitFor();
  await call('frame_update',{boardId,frameId:a,expectedRevision:3,name:'New name'});
  await page.getByText('· v4').waitFor();
  assert.deepEqual(await pos(),manual);
  assert(await button('Save').isDisabled());
  assert.deepEqual(errors,[]);
});

test('v0.15 reflow activity includes the edited frame before moved neighbours', async t=>{
  const {page,call}=await openPanel(t);
  const boardId='default';
  const {frameId}=await call('board_diagram',{boardId,frame:'Edited flow',expectedRevision:1,
    diagram:{nodes:{a:'One',b:'Two'},edges:[['a','b']]}});
  await call('frame_create',{boardId,name:'Lower frame',w:300,h:180,expectedRevision:2,
    relative:{anchor:frameId,side:'below'}});
  const result=await call('board_diagram',{boardId,frameId,expectedRevision:3,reflow:true,
    patch:{addNodes:{c:'Third'},addEdges:[['b','c']]}});
  assert.equal(result.moves.length,1);
  await page.getByText('· v4',{exact:true}).waitFor();
  await page.locator('.presence-chip[title*="Edited flow, Lower frame"]').waitFor({timeout:1600});
});

test('v0.15 Follow does not replay another agent when the current one finishes', async t=>{
  const {page,call,store,panels,button}=await openPanel(t);
  const boardId='default';
  const {frameId:a}=await call('frame_create',{boardId,expectedRevision:1,name:'A',x:0,y:0,w:360,h:180});
  const {frameId:b}=await call('frame_create',{boardId,expectedRevision:2,name:'B',x:5000,y:0,w:360,h:180});
  await page.getByText('· v3',{exact:true}).waitFor();
  const peer=session(store,panels);
  t.after(()=>peer.close());
  await peer.handle(JSON.stringify({threadId:'panel'}));
  let id=0;
  async function second(state) {
    const {result}=JSON.parse(await peer.handle(JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',
      params:{name:'board_activity',arguments:{boardId,state,label:'Second agent',shapeIds:[b]}}})));
    assert.equal(result.structuredContent.sent,1);
  }
  await call('board_activity',{boardId,state:'working',shapeIds:[a],label:'First agent'});
  await button('Follow agent').click();
  await second('working');
  const first=page.locator('.presence-chip').filter({hasText:'First agent'});
  await first.getByText('Jump to agent').waitFor();
  await second('finish');
  await page.getByText('Finished',{exact:true}).waitFor();
  await page.getByText('Finished',{exact:true}).waitFor({state:'detached'});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await first.getByText('Jump to agent').count(),1);
  assert(await button('Stop following agent').isVisible());
});

test('v0.15 Follow catches activity announced before sync and survives automatic camera changes', async t=>{
  const {page,call,button}=await openPanel(t);
  const boardId='default';
  await button('Follow agent').click();
  const add=(name,x,expectedRevision)=>call('frame_create',{boardId,name,x,y:0,w:300,h:200,expectedRevision});
  const {frameId:a}=await add('A',0,1);
  await page.getByText('· v2',{exact:true}).waitFor();
  await call('frame_focus',{boardId,frameId:a});
  await page.waitForTimeout(100);
  assert(await button('Stop following agent').isVisible());
  // Hold a gesture across the notification so the viewer must sync later.
  await page.mouse.move(240,400);
  await page.mouse.down();
  const {frameId:b}=await add('B',5000,2);
  await call('board_activity',{boardId,state:'working',shapeIds:[b],label:'New section'});
  await page.mouse.up();
  await page.getByText('· v3',{exact:true}).waitFor();
  await page.locator('.presence-chip').filter({hasText:'New section'}).waitFor();
  await page.locator('.presence-box').waitFor();
  await call('frame_focus',{boardId,frameId:a});
  await button('Jump to agent').waitFor();
  assert(await button('Stop following agent').isVisible());
});

test('v0.15 offscreen preview can be revealed and saved inspection ignores a local draft', async t=>{
  const {page,button,call,store,errors}=await openPanel(t);
  const boardId='default';
  const {frameId:a}=await call('board_draw',{boardId,expectedRevision:1,
    frame:{name:'Upper',x:0,y:0,w:360,h:180},fit:false,
    items:[{type:'box',x:40,y:40,w:400,h:80,text:'Check saved overflow'}]});
  const {frameId:b}=await call('frame_create',{boardId,expectedRevision:2,name:'Lower',x:0,y:200,w:360,h:180});
  const {frameId:outside}=await call('frame_create',{boardId,expectedRevision:3,name:'Away',x:5000,y:0,w:360,h:180});
  await call('frame_focus',{boardId,frameId:outside});
  const before=store.read('panel',boardId);
  const preview=await call('board_repair',{boardId,frameIds:[a,b],mode:'preview',expectedRevision:4});
  assert.equal(preview.dryRun,true);
  assert.equal(preview.unchanged,undefined);
  await button('Show 2 offscreen').click();
  await button('Show 2 offscreen').waitFor({state:'detached'});
  await button('Apply locally').click();
  await page.getByText(/Unsaved/).first().waitFor();
  const report=await call('board_inspect',{boardId});
  assert.equal(report.revision,4);
  assert.equal(report.unmeasured,0);
  assert.deepEqual(report.issues.map(i=>i.kind).sort(),['frame-gap','outside-frame']);
  assert.deepEqual(store.read('panel',boardId),before);
  assert(await button('Save').isEnabled());
  assert.deepEqual(errors,[]);
});
