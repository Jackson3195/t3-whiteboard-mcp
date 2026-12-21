// Isolated regression probe for connected viewers retained across the v0.13 upgrade.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { baseline } from './stage.mjs'

const root = resolve(import.meta.dirname, '../..')
mkdirSync(resolve(root, '.build'), { recursive: true })
const tmp = mkdtempSync(resolve(root, '.build/upgrade-presence-'))
const boardId = 'upgrade', threadId = 'test'
let browser, panels, rpc, store, id = 0

async function build(rev) {
  const dir = resolve(tmp, rev)
  mkdirSync(dir)
  const parts = ['server', 'editor', 'scripts', 'shared', 'package.json']
  if (rev === 'candidate') {
    for (const entry of parts) cpSync(resolve(root,entry),resolve(dir,entry),{recursive:true})
  } else {
    const input = execFileSync('git', ['archive', rev, ...parts], { cwd: root })
    execFileSync('tar', ['-xf', '-'], { cwd: dir, input })
  }
  symlinkSync(resolve(root, 'node_modules'), resolve(dir, 'node_modules'), 'dir')
  execFileSync(process.execPath, ['scripts/build-editor.mjs'], { cwd: dir })
  const { BoardStore } = await import(resolve(dir, 'server/store.mjs'))
  const { session } = await import(resolve(dir, 'server/session.mjs'))
  const { startPanels } = await import(resolve(dir, 'server/panel.mjs'))
  return async () => {
    store = new BoardStore(resolve(tmp, 'data'))
    panels = await startPanels(store)
    rpc = session(store, panels)
    await rpc.handle(JSON.stringify({ threadId }))
  }
}
async function stop() {
  await rpc?.close()
  await panels?.close()
  store?.close()
  rpc = panels = store = undefined
}
async function call(name, args = {}) {
  const { result } = JSON.parse(await rpc.handle(JSON.stringify({
    jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: name === 'board_list' ? {} : { boardId, ...args } },
  })))
  assert(!result.isError, result.content[0].text)
  return result.structuredContent
}
async function connected(revision, previous) {
  for (let i = 0; i < 150; ++i) {
    const viewers = (await call('board_list')).panels ?? []
    if (viewers.length === 1 && viewers[0].panelId !== previous &&
        viewers[0].revision === revision && viewers[0].unsaved === false) return viewers[0].panelId
    await delay(80)
  }
  throw Error('Expected one synced, saved tab')
}
try {
  const from13 = process.argv.includes('--from-013')
  const old = await build(from13 ? baseline : '6e31e39')
  const candidate = process.argv.includes('--candidate')
  const current = await build(candidate ? 'candidate' : baseline)
  await old()
  const { target } = await call('board_open')
  const { frameId, shapeIds } = await call('board_draw', {
    expectedRevision: 1, frame: { name: 'Section 2', x: 0, y: 0, w: 580, h: 260 },
    items: [{ type: 'box', x: 40, y: 40, w: 500, h: 160, text: 'Block A' }],
  })
  const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (existsSync(brave) ? brave : undefined) })
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const subscriptions = []
  page.on('websocket', ws => ws.on('framesent', ({ payload }) => {
    if (typeof payload !== 'string' || !payload.startsWith('{')) return
    const msg = JSON.parse(payload)
    if (msg.context) subscriptions.push(msg.activityV1 === true)
  }))
  await page.goto('http://127.0.0.1:' + target.port + target.path)
  await page.locator('.tl-canvas').first().waitFor()
  await connected(2)
  await stop()
  await current()
  // Tab remains open and automatically reconnects on the same origin.
  await connected(2)
  await call('board_edit', { expectedRevision: 2, changes: [{ shapeId: shapeIds[0], text: 'Block A updated' }] })
  await page.getByText('Block A updated', { exact: true }).first().waitFor()
  let panelId = await connected(3)
  const saved = store.read(threadId, boardId)
  const chip = page.locator('.presence-chip')
  const mark = args => call('board_activity', { state: 'working', label: 'Check block', ...args })
  const clear = () => call('board_activity', { state: 'clear' })
  for (const fresh of [false, true]) {
    if (fresh) {
      await page.reload()
      await page.locator('.tl-canvas').first().waitFor()
      panelId = await connected(3, panelId)
      await page.getByRole('button', { name: 'Hide activity' }).waitFor()
    }
    const subscribed = fresh || from13
    assert.equal(subscriptions.at(-1), subscribed)
    if (candidate) {
      const [viewer] = (await call('board_list')).panels
      assert.equal(viewer.outdated,!fresh)
      assert.equal(viewer.activitySubscribed,subscribed)
      if (!fresh) assert.match(viewer.action,/reload/i)
    }
    const counts = []
    for (const args of [{ shapeIds: [frameId] }, { zone: { pageId: 'page:page', x: 0, y: 0, w: 580, h: 260 } },
      { shapeIds }, { shapeIds, agent: 'Agent A' }]) {
      const { sent, reason } = await mark(args)
      if (candidate && !subscribed) assert.equal(reason,'OUTDATED_VIEWER')
      counts.push(sent)
      assert.equal(sent, Number(subscribed))
      if (subscribed) await chip.waitFor()
      else assert.equal(await chip.count(), 0)
      await clear()
      await chip.waitFor({ state: 'detached' })
    }
    const read = await call('board_read', { frameId, activity: 'Checking section' })
    assert.equal(Object.hasOwn(read, 'sent'), false)
    if (candidate && !subscribed) assert.equal(read.activityDelivery.reason,'OUTDATED_VIEWER')
    if (subscribed) await page.getByText('Checking section', { exact: true }).waitFor()
    else assert.equal(await chip.count(), 0)
    await clear()
    await chip.waitFor({ state: 'detached' })
    console.log(JSON.stringify({viewer:fresh ? 'reloaded' : 'reconnected', revision:3, subscribed:subscriptions.at(-1),
      sent:counts, labelledReadVisible:subscribed, labelledReadHasSent:false}))
  }
  await page.getByRole('button', { name: 'Hide activity' }).click()
  assert.equal((await mark({ shapeIds })).sent, 1)
  await page.waitForTimeout(150)
  assert.equal(await chip.count(), 0)
  await page.getByRole('button', { name: 'Show activity' }).click()
  await chip.waitFor()
  await clear()
  await chip.waitFor({ state: 'detached' })
  assert.deepEqual(store.read(threadId, boardId), saved)
  assert.deepEqual(errors, [])
  console.log('PASS Hidden activity still sends to one tab. Showing it reveals the marker. Saved board unchanged.')
} finally {
  await browser?.close()
  await stop()
  rmSync(tmp, { recursive: true, force: true })
}
