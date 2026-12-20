import { mkdtempSync, rmSync } from 'node:fs';
import { BoardStore } from '../server/store.mjs';
import { session } from '../server/session.mjs';

const boardId = 'default';

export async function fixture(t) {
  const dir = mkdtempSync('/tmp/board-test-');
  const store = new BoardStore(dir);
  const read = () => store.read('test', boardId);
  const panels = {
    async command(thread, panelId, { shapeIds }) {
      const records = read().snapshot.store;
      return { value: Object.fromEntries(shapeIds.map(id => {
        const { x, y, props } = records[id];
        return [id, { x, y, w: props.w ?? props.end.x, h: props.h ?? props.end.y }];
      })) };
    },
  };
  const rpc = session(store, panels);
  await rpc.handle(JSON.stringify({ threadId: 'test' }));
  t.after(async () => { await rpc.close(); store.close(); rmSync(dir, { recursive: true }); });
  store.open('test', boardId, 'Test');
  let id = 0;
  async function raw(name, args = {}) {
    const result = JSON.parse(await rpc.handle(JSON.stringify({
      jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args },
    }))).result;
    return result;
  }
  async function call(name, args = {}) {
    const result = await raw(name, args);
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent;
  }
  function change(name, args) {
    return call(name, { boardId, expectedRevision: read().revision, ...args });
  }
  function edit(fn) {
    const { snapshot, revision } = read();
    fn(snapshot.store);
    store.update('test', { boardId, expectedRevision: revision, snapshot });
  }
  return { call, raw, read, change, edit, panels, store };
}
