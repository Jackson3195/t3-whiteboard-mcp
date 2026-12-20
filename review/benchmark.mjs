// Run from the project root after npm run build:editor. No live T3 account or boards.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright-core';

const home = mkdtempSync('/tmp/whiteboard-review-');
const run = join(home, '.t3-whiteboards', 'run');
mkdirSync(run, { recursive: true, mode: 0o700 });
const server = spawn(process.execPath, ['server/server.mjs', join(run, 'server.sock'), '3'], {
  env: { ...process.env, HOME: home }, stdio: ['ignore', 'ignore', 'inherit', 'pipe'],
});
const client = new Client({ name: 'whiteboard-review', version: '1' });
const now = () => performance.now();
const size = obj => Buffer.byteLength(JSON.stringify(obj));
const stats = xs => {
  const sorted = xs.toSorted((a, b) => a - b);
  const percentile = p => +sorted[Math.ceil(p * xs.length) - 1].toFixed(2);
  return { n: xs.length, p50: percentile(.5), p95: percentile(.95) };
};
const boardId = 'todo';
let browser;
const calls = new Map();
async function call(name, args = {}) {
  if (!calls.has(name)) calls.set(name, { ms: [], inputBytes: 0, resultBytes: 0, failures: 0 });
  const record = calls.get(name);
  record.inputBytes += size(args);
  const start = now();
  try {
    const response = await client.callTool({ name, arguments: args });
    record.resultBytes += size(response.structuredContent ?? response.content);
    if (response.isError) throw new Error(response.content[0].text);
    return response.structuredContent;
  } catch (error) {
    record.failures++;
    throw error;
  } finally {
    record.ms.push(now() - start);
  }
}
try {
  assert.equal(String((await once(server.stdio[3], 'data'))[0]), 'R');
  const sessionStart = now();
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('server/connector.mjs')],
    env: { HOME: home, T3CODE_THREAD_ID: 'review' },
  }));
  const { tools } = await client.listTools();
  console.log('One connector handshake + discovery (ms)', now() - sessionStart,
    'tools', tools.length, 'schema + metadata JSON bytes', size(tools));
  console.log('board_diagram tool definition bytes', size(tools.find(t => t.name === 'board_diagram')));
  const recipes = readFileSync('skills/whiteboard-drawing/references/layouts.md', 'utf8');
  const [items] = [...recipes.matchAll(/```json\s*([\s\S]+?)```/g)].map(m => JSON.parse(m[1]));
  const { target } = await call('board_open', { boardId });
  const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (existsSync(brave) ? brave : undefined) });
  const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  page.setDefaultTimeout(6000);
  const start = now();
  await page.goto('http://127.0.0.1:' + target.port + target.path);
  await page.locator('.tl-canvas').first().waitFor();
  console.log('One sidebar page load to canvas (ms), excluding browser launch and T3 docking', now() - start);
  const rounds = 20;
  const metrics = { wrap: [], explicit: [], framed: [], diagram: [] };
  const name = 'TODO';
  const rectangle = { name, x: 0, y: 0, w: 1760, h: 624 };
  const [sequence, ...extras] = items;
  const diagram = { participants: sequence.participants,
    workstreams: extras.slice(0, 2).map(h => h.text),
    phases: sequence.phases.map((p, i) => ({ name: p.name, notes: extras[i + 2].rows[0],
      messages: p.messages.map(m => [m.from, m.to, m.text, ...(m.reply ? [true] : [])]) })) };
  const strategies = Object.keys(metrics);
  for (let i = 0; i <= rounds; i++) {
    strategies.push(strategies.shift());
    for (const strategy of strategies) {
      const row = { inputBytes: 0, resultBytes: 0, toolCalls: 0 };
      await page.waitForFunction(() => !document.querySelector('.tl-shape[data-shape-type]'));
      await page.evaluate(() => {
        const start = performance.now();
        window.firstContent = new Promise(resolve => {
          function sample() {
            const visible = [...document.querySelectorAll('.tl-shape[data-shape-type]:not([data-shape-type="frame"])')]
              .some(el => {
                const b = el.getBoundingClientRect();
                return b.width && b.height && b.bottom > 0 && b.right > 0 && b.left < innerWidth && b.top < innerHeight;
              });
            if (visible) resolve(performance.now() - start);
            else if (performance.now() - start > 6000) resolve(null);
            else requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
        });
      });
      async function timed(tool, args) {
        row.toolCalls++;
        row.inputBytes += size(args);
        const t = now();
        const result = await call(tool, args);
        row[tool] = now() - t;
        row.resultBytes += size(result);
        return result;
      }
      const t = now();
      const { boards: [board] } = await timed('board_list', {});
      const args = { boardId, expectedRevision: board.revision };
      let frame, drawing;
      if (strategy === 'diagram') {
        frame = await timed('board_diagram', { ...args, frame: name, diagram });
        assert.equal(frame.revision, args.expectedRevision + 1);
        assert.equal(frame.created, 21);
      } else if (strategy === 'framed') {
        frame = await timed('board_draw', { ...args, frame: rectangle, items, summary: true });
        assert.equal(frame.created, 21);
      } else if (strategy === 'explicit') {
        frame = await timed('frame_create', { ...args, ...rectangle });
        drawing = await timed('board_draw', { ...args, expectedRevision: frame.revision, frameId: frame.frameId, items, summary: true });
      } else {
        drawing = await timed('board_draw', { ...args, items });
        frame = await timed('frame_create', { ...args, expectedRevision: drawing.revision, name, padding: 40, shapeIds: drawing.shapeIds });
      }
      const focused = await timed('frame_focus', { boardId, frameId: frame.frameId });
      row.throughFocus = now() - t;
      await page.waitForFunction(() => document.querySelectorAll('.tl-shape[data-shape-type="note"]').length === 4 &&
        !!document.querySelector('.tl-frame-heading') && document.body.innerText.includes('GET /tasks'));
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      row.throughDomAndTwoFrames = now() - t;
      row.firstContentFrame = await page.evaluate(() => window.firstContent);
      assert.ok(row.firstContentFrame > 0);
      row.writes = focused.revision - args.expectedRevision;
      assert.equal(row.writes, ['framed', 'diagram'].includes(strategy) ? 1 : 2);
      if (i) metrics[strategy].push(row);
      // Cleanup reads are outside the timing window for all paths.
      const children = await call('board_read', { boardId, frameId: frame.frameId });
      assert.equal(children.shapes.length, 20);
      const reset = await call('board_delete', { boardId, expectedRevision: focused.revision,
        shapeIds: [frame.frameId, ...children.shapes.map(s => s.id)] });
      await page.getByText('· v' + reset.revision, { exact: true }).waitFor();
    }
  }
  for (const [strategy, rows] of Object.entries(metrics)) {
    console.log(strategy, Object.fromEntries(Object.keys(rows[0]).map(k => [k, stats(rows.map(row => row[k]))])));
  }
  await browser.close();
  browser = undefined;
  const cold = [];
  for (let i = 0; i < rounds; i++) {
    const started = now();
    const saved = await call('board_diagram', { boardId: 'cold-' + i, expectedRevision: 0, frame: name, diagram });
    cold.push(now() - started);
    assert.equal(saved.revision, 1);
    assert.equal(saved.created, 21);
  }
  console.log('No-panel board_diagram fresh browser and new board (ms)', stats(cold));
  for (const count of [20, 100, 500]) {
    const boardId = 'size-' + count;
    await call('board_open', { boardId });
    const items = Array.from({ length: count }, (_, i) => ({
      type: 'box', x: i % 20 * 220, y: Math.floor(i / 20) * 100, w: 180, h: 72, text: 'Task ' + i,
    }));
    const drawing = await call('board_draw', { boardId, expectedRevision: 1, items });
    const summary = await call('board_draw', { boardId: 'quick-' + count, expectedRevision: 0, summary: true, items });
    const one = await call('board_read', { boardId, shapeIds: [drawing.shapeIds[0]] });
    assert.equal(summary.created, count);
    assert.equal(one.shapes[0].text, 'Task 0');
    assert.ok(size(summary) < 512 && size(one) < 1024);
    const layoutStart = now();
    await call('board_layout', { boardId, expectedRevision: 2, shapeIds: drawing.shapeIds, mode: 'grid', dryRun: true });
    const gridPreviewMs = now() - layoutStart;
    const compact = await call('board_read', { boardId, compact:true });
    const full = await call('board_read', { boardId });
    const editTimes = [];
    for (let i=0;i<20;i++) {
      const t = now();
      await call('board_edit',{boardId,expectedRevision:i+2,changes:[{shapeId:drawing.shapeIds[0],text:'Edited '+i}]});
      editTimes.push(now() - t);
    }
    console.log({count, summaryBytes:size(summary), singleShapeBytes:size(one), gridPreviewMs, drawResultBytes:size(drawing), compactBytes:size(compact), fullBytes:size(full), editMs:stats(editTimes)});
  }
  const fit = readFileSync('skills/whiteboard-drawing/references/fit-text.md', 'utf8');
  const input = JSON.stringify(JSON.parse(fit.split("<<'JSON'")[1].split('\nJSON')[0]));
  const timings = [];
  let expanded;
  for (let i = 0; i < 5; i++) {
    const t = now();
    expanded = JSON.parse(execFileSync(process.execPath, ['skills/whiteboard-drawing/scripts/fit-rows.mjs'], { input }));
    timings.push(now() - t);
  }
  console.log('Fit rows CLI ms', timings, 'input bytes', Buffer.byteLength(input), 'output bytes', size(expanded));
} finally {
  // A failure stops the run immediately. No automatic retry hides failures.
  for (const [tool, { ms, ...counts }] of calls) console.log(tool, { ...counts, retries: 0, ms: stats(ms) });
  await browser?.close();
  await client.close();
  if (server.exitCode === null && !server.signalCode) {
    const exited = once(server, 'exit');
    server.stdio[3].end();
    await exited;
  }
  rmSync(home, { recursive: true, force: true });
}
