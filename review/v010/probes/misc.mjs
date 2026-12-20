import {lab,stage,sequence,place,preflight,chain,enclose,box,arrow,bind,inspectPath,visibility} from '../lab.mjs'
import {todo} from '../cases.mjs'
const t=async(n,f)=>{try{console.log(n,JSON.stringify(await f()))}catch(e){console.log(n,'ERR',e.message.slice(0,200))}}
const fr={name:'x',w:900,h:400}
await t('preflight arrow crosses card',()=>preflight({frame:fr,items:[...['A','B','C'].map((s,i)=>box(s,40+i*280,40)),{type:'arrow',x:140,y:128,x2:700,y2:128}]}))
await t('preflight arrow through middle',()=>preflight({frame:fr,items:[...['A','B','C'].map((s,i)=>box(s,40+i*280,40)),arrow(244,80,596,80)]}))
await t('preflight arrow outside frame',()=>preflight({frame:{name:'x',w:500,h:130},items:[box('A',40,40),box('B',290,40),arrow(140,125,390,125,'a very long arrow label here')]}))
await t('preflight mixed widths',()=>preflight({frame:fr,items:[box('A',40,40),box('B',400,40,240)]}))
await t('preflight 8px gap pair',()=>preflight({frame:fr,items:[box('A',40,40),box('B',250,40),arrow(242,80,248,80)]}))
await t('place empty',()=>place({w:500,h:100},[]))
await t('place note',()=>place({w:500,h:100},[{type:'note',x:0,y:0,props:{}}]))
await t('place negative',()=>place({w:500,h:100},[{type:'geo',x:-900,y:-900,props:{w:2000,h:1000}}]))
await lab(async open=>{
 await t('long notes',async()=>{const s=structuredClone(todo);s.phases[0].notes[0]='Keep the complete identifier and preserve every attendee, then notify the organiser about the change and log it for audit purposes. Retry later on.'.repeat(2)
  const ctx=await open('long');const r=await stage(ctx,sequence(s),1).commit();await ctx.call('frame_focus',{frameId:r.frameId});await ctx.paint()
  await ctx.page.screenshot({path:'seq-long.png'});return ctx.page.locator('.tl-shape[data-shape-type="note"]').evaluateAll(e=>e.map(x=>{const b=x.getBoundingClientRect();return [b.top|0,b.bottom|0]}))})
 await t('long heading',async()=>{const s=structuredClone(todo);s.workstreams=['Mobile application','Backend services']
  const ctx=await open('head');const r=await stage(ctx,sequence(s),1).commit();await ctx.call('frame_focus',{frameId:r.frameId});await ctx.paint();await ctx.page.screenshot({path:'seq-head.png'})
  return ctx.page.locator('.tl-shape[data-shape-type="text"]').evaluateAll(e=>e.map(x=>{const b=x.getBoundingClientRect();return [b.left|0,b.right|0]}))})
 await t('stale',async()=>{const ctx=await open('stale');const a=stage(ctx,enclose('A',chain(['a','b'])),1);await ctx.call('board_draw',{expectedRevision:1,items:[box('race',900,900)]});return a.commit()})
 await t('chain bindings',async()=>{const ctx=await open('cb');await stage(ctx,{items:chain(['a','b','c'])},1).commit();return (await ctx.call('board_read',{compact:true})).bindings.length})
 await t('bind diagonal+start move',async()=>{const ctx=await open('bm');const {shapeIds:[a,b,e]}=await stage(ctx,{items:chain(['a','b']),decorate:([a,b,e],r)=>bind(r,e,a,b)},1).commit();await ctx.call('board_move',{expectedRevision:2,shapeIds:[a],dx:-200,dy:300});await ctx.paint();return [await inspectPath(ctx.page,e,a,b),await ctx.page.getByText(/Unsaved/).count()]})
 await t('occupied origin',async()=>{const ctx=await open('occ');await ctx.call('board_draw',{expectedRevision:1,items:[box('old',100,100)]});const r=await stage(ctx,sequence(todo),2).commit();return r.revision})
})
for(const w of [600,800,1440])await t('focus width '+w,()=>lab(async open=>{const ctx=await open('w');const r=await stage(ctx,sequence(todo),1).commit();await ctx.call('frame_focus',{frameId:r.frameId});await ctx.paint();await ctx.page.waitForTimeout(400);const focused=await visibility(ctx.page)
 await ctx.page.mouse.move(55,404);await ctx.page.keyboard.down('Control');await ctx.page.mouse.wheel(0,18);await ctx.page.waitForTimeout(90);await ctx.page.mouse.wheel(0,14);await ctx.page.keyboard.up('Control');await ctx.page.waitForTimeout(350);return {focused,corrected:await visibility(ctx.page)}},w))
