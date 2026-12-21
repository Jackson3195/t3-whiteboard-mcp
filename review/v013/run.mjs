import {lab} from './lab.mjs';
import {auth} from '../v010/cases.mjs';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve(process.argv[2] ?? '.build/v013');
mkdirSync(out,{recursive:true});
const results={};
const round=n=>+n.toFixed(2);
function stats(a){
  a.sort((x,y)=>x-y);
  return {n:a.length,median:round((a[9]+a[10])/2),p95:round(a[18])};
}
const {frame,...diagram}=auth;
const boardId='default';
for(const candidate of [false,true])await lab(candidate,async({store,client,open})=>{
  const variant=candidate?'after':'before', result=results[variant]={};
  const call=await client(), read=()=>store.read('lab',boardId);
  const {frameId}=await call('board_diagram',{boardId,frame,diagram,expectedRevision:0});
  const nodes=Object.fromEntries(Object.values(read().snapshot.store).filter(s=>s.meta?.whiteboardNode).map(s=>[s.meta.whiteboardNode,s.id]));
  const code='export function onFailure(count: number) {\n  if (count >= 3) {\n    return lockAccount();\n  }\n  return retry();\n}';
  const {shapeIds:[block]}=await call('board_draw',{boardId,expectedRevision:1,items:[{type:'code',language:'typescript',filename:'auth.ts',x:700,y:248,code}]});
  const page=await open(call);
  const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
  const state=()=>page.evaluate(()=>{const e=window.spikeEditor; return {camera:e.getCamera(),selection:e.getSelectedShapeIds(),
    undo:e.getCanUndo(),editing:e.getEditingShapeId(),disabled:document.querySelector('button.primary').disabled}});
  const box=page.locator('.presence-box'), chip=page.locator('.presence-chip');
  const waitRevision=revision=>page.getByText('· v'+revision,{exact:true}).waitFor();
  const intent=async(ids,label='Adding retry logic',who=call,agent='Astra')=>who('board_activity',{state:'working',agent,boardId,shapeIds:ids,label});
  const clear=(who=call)=>who('board_activity',{boardId,state:'clear'});
  await page.evaluate(()=>{window.samples=[]; requestAnimationFrame(function tick(){
    const el=document.querySelector('[data-phase] .presence-chip');
    const phase=el?.parentElement?.dataset;
    const t=el?.getBoundingClientRect().width ? phase.phase+phase.rev : null;
    window.samples.push(t||'-');requestAnimationFrame(tick);
  });});
  await shot(variant+'-idle');
  let finalSave; const saved=[],visible=[];
  let working=0, finished=0;
  for(let i=0;i<=20;i++){
    const args={boardId,expectedRevision:2+i,changes:[{shapeId:block,code:code+'\n// Check '+i}]};
    await page.evaluate(()=>{window.samples=[]});
    const start=performance.now();
    const receipt=await call('board_edit',args);
    const save=finalSave=performance.now();
    assert.equal(receipt.revision,3+i);
    await page.waitForFunction(n=>document.querySelector('[data-code]')?.textContent.includes('// Check '+n)&&
      document.querySelector('[role=status]').textContent.includes('v'+(n+3)),i);
    const time=performance.now();
    const samples=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(window.samples))));
    if(i){saved.push(save-start);visible.push(time-start);working+=Number(samples.includes('working'+(i+2)));finished+=Number(samples.includes('done'+(i+3)));}
  }
  Object.assign(result,{saveMs:stats(saved),renderMs:stats(visible),workingFramesObservedIn:working,doneObservedIn:finished});
  console.log(variant,result);
  if(candidate) {
    await page.locator('[data-phase=done] .presence-chip').waitFor();
    await shot('auto-complete');
    await chip.waitFor({state:'detached'});
    result.completionExpiryMs=round(performance.now()-finalSave);
  }
  const before=read(), initial=await state();
  const ids=[nodes.validate,nodes.failure,nodes.success];
  if(candidate){
    const t=performance.now();
    assert.equal((await intent(ids)).sent,1);
    await page.locator('[data-phase=working] .presence-chip').waitFor();
    result.intentObservedMs=round(performance.now()-t);
    await shot('planning');
    const initialBounds=await box.boundingBox();
    await page.waitForTimeout(900);
    assert.equal(await box.count(),1);
    assert.deepEqual(read(),before);
    assert.deepEqual(await state(),initial);
    await page.evaluate(()=>{const e=window.spikeEditor;const c=e.getCamera();e.setCamera({...c,x:c.x+30})});
    await page.waitForFunction(x=>Math.abs(document.querySelector('.presence-box').getBoundingClientRect().x-x)>5,initialBounds.x);
    const b=await box.boundingBox();
    assert(Math.abs(b.x-initialBounds.x-30*initial.camera.z)<1);
    await page.evaluate(c=>window.spikeEditor.setCamera(c),initial.camera);
    await intent([block],'Updating TypeScript');
    await chip.getByText(/TypeScript/).waitFor();
    await shot('handoff');
    assert.equal(await box.count(),1);
    const other=await client();
    await intent(ids,'Checking branches',other,'Opus');
    await page.waitForFunction(()=>document.querySelectorAll('.presence-box').length===2);
    const inks=await box.evaluateAll(els=>els.map(e=>getComputedStyle(e).outlineColor));
    assert.equal(new Set(inks).size,2);
    await shot('two-agents');
    await other.close();
    await page.waitForFunction(()=>document.querySelectorAll('.presence-box').length===1);
    assert.match(await chip.innerText(),/TypeScript/);
    await page.getByRole('button',{name:'Hide activity',exact:true}).click();
    await chip.waitFor({state:'detached'});
    await page.getByRole('button',{name:'Show activity',exact:true}).click();
    await chip.waitFor();
    await clear();
    await chip.waitFor({state:'detached'});
    assert.deepEqual(read(),before);
    await call('board_edit',{boardId,expectedRevision:23,changes:[{shapeId:block,code:code+'\n// Check 20'}]});
    await page.waitForTimeout(110);
    assert.equal(await chip.count(),0);
    assert.deepEqual(read(),before);
    await intent([block]);
    await assert.rejects(call('board_edit',{boardId,expectedRevision:1,changes:[{shapeId:block,code}]}),/conflict/);
    await chip.waitFor();
    assert.match(await chip.innerText(),/Astra/);
    await clear(); await chip.waitFor({state:'detached'});
    assert.deepEqual(read(),before);
    await call('board_layout',{boardId,expectedRevision:23,mode:'flow-down',frameId,dryRun:true});
    assert.equal(await chip.count(),0);
    const zone={pageId:'page:page',x:3400,y:1600,w:300,h:180};
    await call('board_activity',{boardId,state:'working',label:'Preparing a new area',zone});
    await page.getByText('Jump to agent').waitFor();
    assert.deepEqual((await state()).camera,initial.camera);
    await shot('offscreen');
    await page.getByText('Jump to agent').click();
    await box.waitFor();
    assert.notDeepEqual((await state()).camera,initial.camera);
    await page.getByRole('button',{name:'Follow agent',exact:true}).click();
    await intent([block]);
    await page.waitForFunction(()=>document.querySelector('.presence-box') && !document.querySelector('.presence-chip button'));
    await page.mouse.move(400,380);await page.mouse.wheel(0,5);
    await page.getByRole('button',{name:'Follow agent',exact:true}).waitFor();
    await clear();
    await page.evaluate(c=>window.spikeEditor.setCamera(c),initial.camera);
    const foreign=await client('different');
    const foreignPage=await open(foreign);
    const sibling=await open(call,'other');
    await intent([block],'Updating TypeScript');
    const second=await open(call,boardId,490,'light');
    await second.locator('.presence-chip').waitFor();
    await second.screenshot({path:resolve(out,'narrow.png')});
    for(const width of [490,360]) {
      await second.setViewportSize({width,height:780});
      await second.waitForFunction(w=>window.spikeEditor.getViewportScreenBounds().w<=w,width);
      await second.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await second.screenshot({path:resolve(out,'sidebar-'+width+'.png')});
      const chipBox=await second.locator('.presence-chip').boundingBox();
      assert(chipBox.x>=0 && chipBox.x+chipBox.width<=width);
      const buttons=await second.evaluate(()=>[...document.querySelectorAll('.tl-container button')].filter(b=>
        /undo|redo|delete/i.test([b.title,b.dataset.testid,b.ariaLabel].join(' ')) && b.offsetWidth).map(b=>{
          const {x,y,width,height}=b.getBoundingClientRect();
          return [b.dataset.testid,document.elementsFromPoint(x+width/2,y+height/2).some(e=>e.closest('.presence-options'))];
        }));
      console.log('toolbar',width,buttons);
      assert(buttons.some(([id])=>/undo/i.test(id)) && buttons.every(([,covered])=>!covered));
    }
    for(const hidden of [foreignPage,sibling])assert.equal(await hidden.locator('.presence-chip').count(),0);
    for(const tab of [foreignPage,sibling,second]) await tab.close();
    await clear(); await page.bringToFront();
    await page.evaluate(()=>window.spikeEditor.selectNone());
    const exported=()=>page.evaluate(async()=>{
      const e=window.spikeEditor;
      return (await e.toImageDataUrl([...e.getCurrentPageShapeIds()],{format:'png',background:true})).url;
    });
    const a=await exported();
    await intent(ids,'Activity should not export');
    await box.waitFor();
    const b64=await exported();
    assert(a.length>1000 && a===b64,'PNG changed with presence');
    result.pngIdentical=true;
    await clear();
  } else {
    await assert.rejects(intent(ids));
  }
  await page.evaluate(k=>window.spikeEditor.select(k),nodes.login);
  await page.waitForFunction(()=>document.querySelector('.selection'));
  await page.waitForTimeout(300);
  result.selectionStatus=await page.getByRole('status').first().textContent().catch(()=>null);
  result.keyedSelectionConnected=!!(await call('board_list')).panels?.some(p=>p.selection?.[0]?.nodeKey==='login');
  await shot(variant+'-selection');
  assert.equal(result.keyedSelectionConnected,candidate);
  if(candidate) {
    const selected=await state();
    await intent(ids);
    await box.waitFor();
    assert.deepEqual(await state(),selected);
    await page.evaluate(id=>{const e=window.spikeEditor;e.markHistoryStoppingPoint('manual');e.updateShape({id,type:'geo',x:e.getShape(id).x+5})},nodes.login);
    await page.getByText(/Unsaved/).first().waitFor();
    const dirty=await state();
    await intent([block],'Inspecting');
    await chip.getByText(/Inspecting/).waitFor();
    assert.deepEqual(await state(),dirty);
    await assert.rejects(call('board_edit',{boardId,expectedRevision:23,changes:[{shapeId:block,code}]}),/unsaved/);
    await clear();
    assert.deepEqual(read(),before);
    result.isolation='same thread + board only';
    result.draft='unchanged, write refused';
  }
  console.log(result);
});
writeFileSync(resolve(out,'results.json'),JSON.stringify(results,null,2)+'\n');
