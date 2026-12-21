// One variable at a time: run v0.13 twice. Only the second copy adds
// inferred read markers. Both run actual MCP sessions in disposable stores.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { baseline } from './stage.mjs'

const root=resolve(import.meta.dirname,'../..')
const out=resolve(process.argv[2] ?? '.build/v014')
mkdirSync(out,{recursive:true})
const results={}

// Inferred activity has a short lifetime. Agents that explicitly declare
// a task own it across reads, intermediate writes and retries.
function prototype(file) {
  const path=file('server/activity.mjs')
  const change=(s,from,to)=>{
    assert.equal(s.split(from).length,2)
    return s.replace(from,()=>to)
  }
  let s=readFileSync(path,'utf8')
  s=change(s,'function start(boardId, details) {','function start(boardId, details, inferred = false) {\n    const ttl = inferred ? 12000 : lease;')
  s=change(s,'expires: Date.now() + lease,','inferred, expires: Date.now() + ttl,')
  s=change(s,'forget(boardId), lease);','forget(boardId), ttl);')
  s=change(s,'      if (!actions.has(name)',`      if (name === 'board_read' && !args.activity && !args.revision &&
          (args.frameId || args.shapeIds || args.scope === 'selection')) {
        const { boardId, revision } = result;
        const active = tasks.get(boardId);
        if (active && !active.inferred) return;
        const ids = args.frameId ? [args.frameId] : (result.shapes ?? result.hits ?? []).map(s => s.id);
        if (ids.length && ids.length <= 64) start(boardId, {
          shapeIds: ids, revision, agent: 'Agent', label: 'Reviewing section',
        }, true);
        return;
      }
      if (!actions.has(name)`)
  s=change(s,'      if (tasks.has(boardId)) return;',`      const task = tasks.get(boardId);
      if (task && !task.inferred) return;
      if (task) end(boardId);`)
  writeFileSync(path,s)
  const component=file('editor/Presence.jsx')
  writeFileSync(component,change(readFileSync(component,'utf8'),'Math.max(minTop, y - 37)',`Math.max(minTop, y - (
      event.shapeIds?.some(id=>editor.getShape(id)?.type==='frame') ? 68 : 37))`))
}

for(const variant of ['before','after']) {
  const dir=mkdtempSync(resolve(root,'.build/presence14-'))
  const file=path=>resolve(dir,path)
  try {
    const archive=execFileSync('git',['archive',baseline,'server','shared','editor','scripts',
      'package.json','review/v010/lab.mjs'],{cwd:root})
    execFileSync('tar',['-xf','-'],{cwd:dir,input:archive})
    symlinkSync(resolve(root,'node_modules'),file('node_modules'),'dir')
    if(variant==='after') prototype(file)
    execFileSync(process.execPath,['scripts/build-editor.mjs'],{cwd:dir,stdio:'inherit'})
    const {lab}=await import(file('review/v010/lab.mjs'))
    await lab(async open=>{
      const {page,call,paint,read}=await open('presence')
      const draw=(name,y,expectedRevision,text)=>call('board_draw',{expectedRevision,
        frame:{name,x:0,y,w:680,h:210},items:[{type:'box',x:50,y:40,w:580,h:130,text}]})
      const first=await draw('Compose',0,1,'Create a notification')
      const second=await draw('Validate',370,2,'Check the payload')
      await page.reload()
      await page.locator('.tl-canvas').first().waitFor()
      await paint()
      const chip=page.locator('.presence-chip')
      const labels=()=>chip.locator('span:last-child').allTextContents()
      const activity=args=>call('board_activity',args)
      const before=read()
      await call('board_read',{compact:true})
      await paint()
      assert.deepEqual(await labels(),[])
      await call('board_read',{frameId:second.frameId})
      // Simulated pause between two tools. No delay inside a write.
      await page.waitForTimeout(900)
      const during=await labels()
      assert.deepEqual(during,variant==='after'?['Reviewing section']:[])
      await page.locator('.canvas').screenshot({path:resolve(out,'6-'+variant+'.png')})
      if(variant==='after') {
        const overlay=await page.locator('.presence-box').boundingBox()
        const target=await page.locator('[data-shape-id="'+second.frameId+'"]').first().boundingBox()
        assert(Math.abs(overlay.y-target.y+9)<2)
        const chipRect=await chip.boundingBox()
        const heading=await page.locator('.tl-frame-heading-hit-area').filter({hasText:'Validate'}).boundingBox()
        assert(chipRect.y+chipRect.height<heading.y)
        await page.getByRole('button',{name:'Hide activity'}).click()
        assert.deepEqual(await labels(),[])
        await page.getByRole('button',{name:'Show activity'}).click()
        await chip.waitFor()
      }
      assert.deepEqual(read(),before)
      const change=(text,expectedRevision)=>call('board_edit',{expectedRevision,changes:[{shapeId:second.shapeIds[0],text}]})
      await change('Check each field',3)
      await paint()
      assert.deepEqual(await labels(),['Updated'])
      const sent=await activity({state:'working',shapeIds:[first.frameId],label:'Preparing delivery'})
      assert.equal(sent.sent,1)
      await call('board_read',{frameId:second.frameId})
      await change('Validate each field',4)
      await paint()
      assert.deepEqual(await labels(),['Preparing delivery'])
      await activity({state:'clear'})
      await chip.waitFor({state:'detached'})
      await call('board_read',{shapeIds:second.shapeIds,revision:3})
      await paint()
      assert.deepEqual(await labels(),[])
      // Document the conservative rule even for a pinned current revision.
      await call('board_read',{frameId:second.frameId,revision:read().revision})
      await paint()
      assert.deepEqual(await labels(),[])
      if(variant==='after') {
        const started=performance.now()
        await call('board_read',{shapeIds:second.shapeIds})
        await chip.waitFor()
        await chip.waitFor({state:'detached',timeout:14000})
        const elapsed=performance.now()-started
        assert(elapsed>=11500 && elapsed<14000, 'Unexpected read marker duration '+elapsed)
        console.log('Unrenewed marker duration (ms)',Math.round(elapsed))
      }
      results[variant]={during,afterEdit:'Updated',explicitTask:'Preparing delivery',finalRevision:read().revision}
      console.log(variant,results[variant])
    },1000)
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
writeFileSync(resolve(out,'presence.json'),JSON.stringify(results,null,2)+'\n')
