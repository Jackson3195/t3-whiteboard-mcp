import {lab,stage,sequence,flow} from '../lab.mjs'
import {todo} from '../cases.mjs'
await lab(async open=>{const s=structuredClone(todo);const L='Keep the complete identifier and preserve every attendee, then notify the organiser about the change and log it for audit purposes. Retry later if the calendar is not available now.'.slice(0,178);s.phases[0].notes[0]=L;s.phases[1].notes[0]=L
 const ctx=await open('long');const q=sequence(s),r=await stage(ctx,q,1).commit();await ctx.call('frame_focus',{frameId:r.frameId});await ctx.paint();await ctx.page.waitForTimeout(400)
 await ctx.page.screenshot({path:'seq-long.png'})
 console.log(await ctx.page.locator('.tl-shape[data-shape-type="note"],.tl-shape[data-shape-type="frame"]').evaluateAll(e=>e.map(x=>{const b=x.getBoundingClientRect();return x.dataset.shapeType+[b.left|0,b.top|0,b.right|0,b.bottom|0]})),await ctx.page.getByText(/Unsaved/).count())
 const c=await open('longflow');const f=flow({frame:'F',nodes:{a:'Receive the request and validate each of the mandatory fields before continuing to the next step',b:{text:'Has the customer already confirmed the new delivery date?',shape:'diamond'}},edges:[['a','b']]});const z=await stage(c,f,1).commit();await c.call('frame_focus',{frameId:z.frameId});await c.paint();await c.page.waitForTimeout(400);await c.page.screenshot({path:'flow-long.png'})})
