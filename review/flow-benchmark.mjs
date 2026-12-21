// Timed from a prepared MCP request to the first verified display. The model,
// T3 docking and page launch are deliberately outside the measurement.
import assert from 'node:assert/strict';
import { lab, bytes } from './v010/lab.mjs';
import { auth } from './v010/cases.mjs';
import { focus, scene, checkFit, checkRoutes } from './verification/render.mjs';

const { frame, ...diagram } = auth;
const args = { expectedRevision: 1, frame, diagram };
const samples = [], patches = [];
let inputBytes;
await lab(async open => {
  for (let i = 0; i <= 20; i++) {
    const ctx = await open('login-' + i);
    const start = performance.now();
    const result = await ctx.call('board_diagram', args);
    const saved = performance.now();
    assert.equal(result.revision, 2);
    await focus(ctx, result.frameId);
    const view = await scene(ctx, result.frameId);
    checkFit(view, view.of('geo'));
    checkRoutes(view, auth);
    if (i) samples.push({ save: saved - start, verified: performance.now() - start });
    const patch = { addNodes:{lock:'Lock account'}, addEdges:[['failure','lock','Three attempts']] };
    const request = { expectedRevision:2, frameId:result.frameId, patch };
    inputBytes = bytes(request);
    const begin = performance.now();
    const receipt = await ctx.call('board_diagram',request);
    const committed = performance.now();
    assert.equal(receipt.revision,3);
    await focus(ctx,result.frameId);
    const after = await scene(ctx,result.frameId);
    checkFit(after,after.of('geo'));
    checkRoutes(after,{nodes:{...diagram.nodes,...patch.addNodes},edges:[...diagram.edges,...patch.addEdges]});
    for (const c of view.of('geo')) assert.deepEqual(after.of('geo').find(s => s.id === c.id).record,c.record);
    if (i) patches.push({save:committed-begin,verified:performance.now()-begin});
  }
});
for (const [name,results,length] of [['Login',samples,bytes(args)],['Add branch',patches,inputBytes]]) {
console.log(name,'input bytes excluding boardId',length);
for (const key of ['save', 'verified']) {
  const times = results.map(row => row[key]).sort((a, b) => a - b);
  console.log(key, { n: times.length, medianMs: times[9].toFixed(2), p95Ms: times[18].toFixed(2) });
}
}
