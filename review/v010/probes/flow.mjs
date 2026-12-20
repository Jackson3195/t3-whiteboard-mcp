import {lab,stage,flow,inspectPath} from '../lab.mjs'
const N=s=>Object.fromEntries(s.split('').map(c=>[c,'Node '+c]))
const D={text:'Valid?',shape:'diamond'}
const cases={
 skip:{nodes:N('abc'),edges:[['a','b'],['b','c'],['a','c','Skip']]},
 twoBack:{nodes:N('abcd'),edges:[['a','b'],['b','c'],['c','d'],['d','a','Restart'],['c','b','Retry']]},
 wideBack:{nodes:N('abcde'),edges:[['a','b'],['a','c'],['a','d'],['b','e'],['c','e'],['d','e'],['e','a','Again']]},
 reordered:{nodes:{failure:'Show error',success:'Open dashboard',login:'Enter credentials',validate:D},edges:[['login','validate'],['validate','success','Yes'],['validate','failure','No'],['failure','login','Retry']]},
 swapped:{nodes:{login:'Enter credentials',validate:D,failure:'Show error',success:'Open dashboard'},edges:[['login','validate'],['validate','success','Yes'],['validate','failure','No'],['failure','login','Retry']]},
 mutual:{nodes:N('ab'),edges:[['a','b','Go'],['b','a','Back']]},
 dup:{nodes:N('ab'),edges:[['a','b','One'],['a','b','Two']]}}
await lab(async open=>{for(const [k,c] of Object.entries(cases)){try{
 const ctx=await open(k),f=flow({...c,frame:k}),r=await stage(ctx,f,1).commit()
 await ctx.call('frame_focus',{frameId:r.frameId});await ctx.paint();await ctx.page.waitForTimeout(400)
 const ids=Object.keys(c.nodes),cards=r.shapeIds.slice(0,ids.length),paths=[]
 for(const [i,[a,b]] of c.edges.entries()){const s=cards[ids.indexOf(a)],d=cards[ids.indexOf(b)];paths.push(a+'>'+b+JSON.stringify(await inspectPath(ctx.page,r.shapeIds[ids.length+i],s,d,cards.filter(x=>x!==s&&x!==d))))}
 await ctx.page.screenshot({path:'flow-'+k+'.png'})
 console.log(k,'unsaved',await ctx.page.getByText(/Unsaved/).count(),paths.join(' '))
}catch(e){console.log(k,'ERR',e.message.slice(0,200))}}})
