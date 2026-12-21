import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auth } from '../v010/cases.mjs';
import { exercise, checkTwice, checkFit, checkRoutes, focus, reload } from './render.mjs';
import { label } from '../../shared/selection.mjs';
import { languages } from '../../shared/code.mjs';

const { frame, ...diagram } = auth;
test('12.1 append a branch and a return edge in place, then reload', () => exercise('patch-branch',async ctx => {
  const {frameId} = await ctx.call('board_diagram',{expectedRevision:1,frame,diagram});
  await ctx.paint();
  const addNodes = { lock:'Lock account' };
  const addEdges = [['failure','lock','Three attempts'],['success','login','Logout']];
  await ctx.call('board_diagram',{expectedRevision:2,frameId,patch:{addNodes,addEdges}});
  await checkTwice(ctx,frameId,view=>{
    checkFit(view,view.of('geo'));
    checkRoutes(view,{nodes:{...auth.nodes,...addNodes},edges:[...auth.edges,...addEdges]});
  });
}));

test('12.2 refit an existing decision and check the rendered lines', () => exercise('patch-question',async ctx => {
  const {frameId} = await ctx.call('board_diagram',{expectedRevision:1,frame,diagram});
  await ctx.paint();
  const validate = 'Does the account have a verified email address and at least one working second factor?';
  await ctx.call('board_diagram',{expectedRevision:2,frameId,patch:{relabel:{validate}}});
  await checkTwice(ctx,frameId,view=>{
    const question = view.of('geo').find(s=>s.geo==='diamond');
    assert.equal(question.text.replaceAll('\n',' '),validate);
    checkFit(view,view.of('geo'));
    checkRoutes(view,{...auth,nodes:{...auth.nodes,validate:question.text}});
  });
}));

const code = 'export interface Notification<K extends string> {\n\tkey: K; // <script>alert("literal")</script>\n}\n\n';
test('12.3 TypeScript tokens, literal text, copy, direct editing and persistence', () => exercise('code-ts',async ctx=>{
  const {page} = ctx;
  const {frameId,shapeIds:[id]} = await ctx.call('board_draw',{expectedRevision:1,frame:{name:'Code',x:0,y:0,w:100,h:100},
    items:[{type:'code',x:36,y:36,code,language:'typescript',filename:'notification.ts',highlightLines:[2]}]});
  await ctx.paint();
  await focus(ctx,frameId);
  const block=page.locator('[data-code=typescript]');
  await block.waitFor();
  assert(await block.locator('tspan[fill]').count()>=3);
  assert.equal(await block.locator('script').count(),0);
  assert.equal(await block.locator('g rect').count(),1);
  const [png] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export PNG'}).click()]);
  assert.equal(await png.failure(),null);
  assert.match(png.suggestedFilename(),/\.png$/);
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await block.getByText('Copy',{exact:true}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),code);
  const box=await block.boundingBox();
  await page.mouse.dblclick(box.x+120,box.y+70);
  const input=page.getByLabel('Source code');
  await input.waitFor();
  assert.equal(await input.inputValue(),code);
  const edited=code+'const eventId = "001";\n';
  await input.fill(edited);
  await input.press('Escape');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('· v3',{exact:true}).waitFor();
  await reload(ctx);
  assert.equal(label(ctx.read().snapshot.store[id]),edited);
  assert(await block.locator('tspan[fill]').count()>=4);
  assert(await page.getByRole('button',{name:'Save',exact:true}).isDisabled());
}));

test('12.4 insert a code block from the editor and switch languages',()=>exercise('code-insert',async ctx=>{
  const {page}=ctx;
  await page.getByRole('button',{name:'Insert code block'}).click();
  const input=page.getByLabel('Source code');
  await input.fill('foo = 123');
  for (const language of languages) {
    await page.getByLabel('Code language').selectOption(language);
    await page.locator('[data-code='+language+']').waitFor();
  }
  await input.press('Escape');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('· v2',{exact:true}).waitFor();
  await reload(ctx);
  const [saved]=(await ctx.call('board_read',{type:'code'})).shapes;
  assert.equal(saved.language,'plaintext');
  assert.equal(saved.code,'foo = 123');
}));

for (const mode of ['flow-down','flow-right']) {
  test('12.5 retry routes clear every card in '+mode,()=>exercise('retry-'+mode,async ctx=>{
    const {frameId} = await ctx.call('board_diagram',{expectedRevision:1,frame,diagram});
    await ctx.paint();
    await ctx.call('board_layout',{frameId,mode,expectedRevision:2});
    await checkTwice(ctx,frameId,view=>{
      checkFit(view,view.of('geo'));
      checkRoutes(view,auth);
      const axis=mode==='flow-down'?'y':'x';
      const positions=Object.fromEntries(view.of('geo').map(c=>[c.record.meta.whiteboardNode,c.record[axis]]));
      assert(positions.login<positions.validate && positions.validate<positions.failure);
    });
  }));
}

test('12.6 changing geo style cannot invalidate a code block',()=>exercise('code-geo-style',async ctx=>{
  const {page}=ctx;
  await page.getByRole('button',{name:'Insert code block'}).click();
  const input=page.getByLabel('Source code');
  await input.fill('const saved = true;');
  await input.press('Escape');
  await page.getByTestId('style.geo').click();
  await page.getByTestId('style.geo.ellipse').click();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('· v2',{exact:true}).waitFor();
  await reload(ctx);
  const [block]=(await ctx.call('board_read',{type:'code'})).shapes;
  assert.equal(block.code,'const saved = true;');
  assert.equal(ctx.read().snapshot.store[block.id].props.geo,'rectangle');
}));
