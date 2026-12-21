import {fixture} from '../../test/fixture.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {label} from '../../shared/selection.mjs'
import {auth,todo} from '../v010/cases.mjs'
import {arrow,box,flow} from '../v010/lab.mjs'
import {exercise,draw,checkTwice,checkFit,checkGraph,checkRoutes,contains,inside,intersects,sorted} from './render.mjs'

const graph=(ids,edges)=>({frame:'Routes',nodes:Object.fromEntries([...ids].map(id=>[id,'Node '+id])),edges})
const skip=graph('abc',[['a','b'],['b','c'],['a','c','Skip']])
const branch=graph('abcde',[['a','b'],['a','c'],['a','d'],['b','e'],['c','e'],['d','e'],['e','a','Again']])
const parallel=graph('ab',[['a','b','One'],['a','b','Two']])
const returns=graph('abcd',[['a','b'],['b','c'],['c','d'],['d','a','Restart'],['c','b','Retry']])

async function diagram(ctx,{frame,...diagram},position={x:0,y:0}) {
  const expectedRevision=ctx.read().revision
  const result=await ctx.call('board_diagram',{expectedRevision,frame,diagram,...position})
  assert.equal(result.revision,expectedRevision+1)
  await ctx.paint()
  return result
}

function routeTest(name,spec) {
  return exercise(name,async ctx=>{
    const {frameId}=await diagram(ctx,spec)
    await checkTwice(ctx,frameId,view=>checkRoutes(view,spec))
  })
}

test('control: login loop has distinct paths, labels and a readable diamond',()=>
  exercise('login',async ctx=>{
    const {frameId}=await diagram(ctx,auth)
    await checkTwice(ctx,frameId,view=>{
      checkRoutes(view,auth)
      checkFit(view,view.of('geo').filter(c=>c.geo==='diamond'))
    })
  }))

test('control: directed curves clear the middle node and parallel labels separate',async()=>{
  for(const [spec,bends] of [[skip,[0,0,220]],[parallel,[-64,64]],[returns,[0,0,0,220,-100]]]){
    const plan=flow(spec)
    plan.frame.w+=480
    const decorate=plan.decorate
    plan.decorate=(shapes,records)=>{
      decorate(shapes,records)
      for(const s of shapes)s.x+=240
      shapes.filter(s=>s.type==='arrow').forEach((s,i)=>s.props.bend=bends[i])
    }
    await exercise('curves-'+spec.edges.length,async ctx=>{
      const {frameId}=await draw(ctx,plan)
      await checkTwice(ctx,frameId,view=>checkRoutes(view,spec))
    })
  }
})

test('11.1a • A to C clears intermediate card B',()=>routeTest('skip',skip))
test('11.1b • return arrow clears all three branches',()=>routeTest('branch',branch))
test('11.2a • parallel edges have separate lanes and readable labels',()=>routeTest('parallel',parallel))
test('11.2b • nested return labels stay separate',()=>routeTest('returns',returns))

async function diamond(ctx,roomy) {
    const decision={shape:'diamond',text:'Has the customer already confirmed the new delivery date?'}
    const spec={frame:'Review',nodes:{a:'Start',b:decision},edges:[['a','b']]}
    let plan
    if(roomy){
      plan=flow(spec)
      plan.frame.w=640
      plan.frame.h=760
      Object.assign(plan.items[1],{x:40,y:260,w:560,h:440})
    }
    const {frameId}=roomy ? await draw(ctx,plan) : await diagram(ctx,spec)
    await checkTwice(ctx,frameId,view=>{
      checkGraph(view,spec)
      const diamond=view.of('geo').filter(s=>s.geo==='diamond')
      assert.deepEqual(diamond.map(s=>s.text),[decision.text])
      checkFit(view,diamond)
    })
}
test('control: same long decision inside a spacious diamond',()=>
  exercise('roomy-diamond',ctx=>diamond(ctx,true)))
test('11.3 • every rendered line fits inside the four slopes of the diamond',()=>
  exercise('diamond',ctx=>diamond(ctx,false)))

async function preflight({frame,items}) {
  let cleanup
  const {call,read}=await fixture({after:fn=>{cleanup=fn}})
  try {
    const before=read()
    const result=await call('board_draw',{expectedRevision:1,frame:{...frame,x:0,y:0},items,dryRun:true})
    assert.equal(result.dryRun,true)
    assert.deepEqual(read(),before)
    return result.warnings
  } finally { await cleanup() }
}

const frame={name:'Check',w:900,h:400}
const cards=['A','B','C'].map((s,i)=>box(s,40+i*280,40))
const connection=arrow(244,80,596,80)
test('control: validator distinguishes clean cards, overlap and disconnected arrows',async()=>{
  assert.deepEqual(await preflight({frame,items:[cards[0],cards[2],connection]}),[])
  assert.deepEqual(await preflight({frame,items:[cards[0],box('B',160,50)]}),['overlap'])
  assert.deepEqual(await preflight({frame,items:[cards[0],connection]}),['unresolved-connector'])
})

test('11.4a • validator catches a shaft through a third card and clears on correction',async()=>{
  const through=await preflight({frame,items:[...cards,connection]})
  const clear=await preflight({frame,items:[cards[0],box('B',320,200),cards[2],connection]})
  assert.deepEqual(clear,[])
  assert(through.some(issue=>/cross|intersect|collision|obstacle|overlap/.test(issue)),
    'Missing crossing warning: '+JSON.stringify(through))
})
test('11.4b • validation accepts clean cards of different widths',async()=>{
  assert.deepEqual(await preflight({frame,items:[cards[0],box('B',400,40,240)]}),[])
})

test('11.4c • a label alone can collide even when the shaft clears',()=>
  exercise('label-only',async ctx=>{
    const items=[...cards,arrow(140,128,700,128,'Bypass')]
    const {frameId}=await ctx.call('board_draw',{expectedRevision:1,frame:{...frame,x:0,y:0},items})
    await ctx.paint()
    await checkTwice(ctx,frameId,view=>{
      const b=view.of('geo').find(c=>c.text==='B').box
      const [edge]=view.of('arrow')
      assert(!edge.points.some(p=>inside(p,b)),'Fixture shaft crosses card')
      assert(edge.lines.some(line=>intersects(line,b)),'Fixture must overlap B with text alone')
    })
    const warnings=await preflight({frame,items})
    const clear=await preflight({frame,items:[cards[0],box('B',320,200),cards[2],items.at(-1)]})
    assert.deepEqual(clear,[])
    assert(warnings.some(issue=>/label|overlap|collision|intersect/.test(issue)),
      'Missing label collision warning: '+JSON.stringify(warnings))
  }))

function* permutations(keys){
  if(keys.length===0)yield []
  for(const k of keys)for(const rest of permutations(keys.filter(v=>v!==k)))yield [k,...rest]
}

// Compare by logical key. Generated IDs, insertion order and fractional
// indexes are intentionally excluded. Include routes as well as node ranks.
async function fingerprint(ctx,keys) {
  const nodes=Object.fromEntries(keys.map(k=>[k,auth.nodes[k]]))
  // Append each permutation to free space. Fingerprints use frame-local coordinates.
  const {frameId}=await diagram(ctx,{...auth,nodes},{})
  const {snapshot}=ctx.read()
  const shapes=Object.values(snapshot.store).filter(s=>s.parentId===frameId)
  // Fixture labels are unique. Recover keys by label even if the compiler
  // emits cards in a canonical order different from the input object.
  const byText=new Map(keys.map(k=>[nodes[k].text??nodes[k],k]))
  const byId=new Map(shapes.filter(s=>s.type==='geo').map(s=>[s.id,byText.get(label(s))]))
  assert.deepEqual([...byId.values()].sort(),[...keys].sort())
  const bindings=Object.values(snapshot.store).filter(s=>s.typeName==='binding')
  return sorted(shapes.map(s=>{
    const {x,y,props:p}=s
    if(s.type==='geo')return [byId.get(s.id),x,y,p.w,p.h,p.geo]
    const key=terminal=>byId.get(bindings.find(b=>b.fromId===s.id && b.props.terminal===terminal)?.toId)
    return [key('start'),key('end'),x,y,p.start,p.end,p.bend]
  }))
}

test('11.5 • all 24 declarations of the login graph have identical geometry',()=>
  exercise('order',async ctx=>{
    const keys=Object.keys(auth.nodes)
    const original=await fingerprint(ctx,keys)
    assert.equal(original.length,keys.length+auth.edges.length)
    assert.deepEqual(await fingerprint(ctx,keys),original,'Unstable order on repeated input')
    const orders=[...permutations(keys)]
    assert.equal(orders.length,24)
    const changed=[]
    for (const order of orders) if (!isDeepStrictEqual(await fingerprint(ctx,order),original)) changed.push(order)
    assert.equal(changed.length,0,changed.length+' of 24 orders changed layout. First: '+changed[0])
  }))

// Use frame_focus itself. Never zoom the test browser to make an assertion pass.
for(const width of [600,800,1080,1440]) {
  test((width===600?'control:':'11.6 •')+' no content hidden after focus at '+width+' px',()=>
    exercise('focus-'+width,async ctx=>{
      const {frameId}=await diagram(ctx,todo)
      await checkTwice(ctx,frameId,view=>{
        assert.equal(view.children.length,20)
        const blocked=[]
        for(const s of view.children){
          const shapes=s.type==='arrow'?s.lines:[s.box,...s.lines]
          if(shapes.some(b=>!contains(view.viewport,b)||view.controls.some(c=>intersects(b,c))) ||
              s.points?.some(p=>!inside(p,view.viewport)||view.controls.some(c=>inside(p,c)))){
            blocked.push(s.type+' '+s.text)
          }
        }
        assert.deepEqual(blocked,[],'Hidden content: '+blocked.join(', '))
      })
    },width))
}

test('11.7 • automatic placement measures multiline text and leaves the original records intact',()=>
  exercise('placement',async ctx=>{
    const {shapeIds}=await ctx.call('board_draw',{expectedRevision:1,items:[
      {type:'text',x:10,y:300,text:'Heading\nSecond line\nThird line',size:'l'},
      {type:'notes',x:500,y:100,rows:[['Existing note']]}
    ]})
    await ctx.paint()
    const original=ctx.read().snapshot.store
    const result=await ctx.call('board_diagram',{expectedRevision:2,frame:'Below',diagram:{steps:['One','Two']}})
    assert.equal(result.revision,3)
    assert(result.bounds.y>500,'Multiline label was ignored')
    for(const id of shapeIds)assert.deepEqual(ctx.read().snapshot.store[id],original[id])
  }))

test('11.8 • a horizontal retry graph with long labels remains readable after reload',()=>
  exercise('horizontal-flow',async ctx=>{
    const spec={...auth,direction:'right',nodes:{...auth.nodes,
      login:'Enter the credentials for the account that originally placed the order, then continue',
      validate:{shape:'diamond',text:'Is the account still active?'}}}
    const {frameId}=await diagram(ctx,spec)
    await checkTwice(ctx,frameId,view=>{
      checkFit(view,view.of('geo'))
      checkRoutes(view,spec)
    })
  }))

test('11.9 • sticky overflow warning gives a height that fits the saved note',()=>
  exercise('manual-note',async ctx=>{
    const text='Persist the done flag with an idempotency key so that a repeated request cannot toggle the task twice, then return the stored task to the caller with its updated revision number'
    assert.equal(text.length,177)
    const args={expectedRevision:1,frame:{name:'Notes',x:0,y:0,w:300,h:400},
      items:[{type:'notes',x:40,y:40,rows:[[text]]}]}
    const result=await ctx.call('board_draw',{...args,dryRun:true})
    assert.deepEqual(result.warnings,['possible-text-clip'])
    const height=result.suggestedNoteHeights[0]
    assert(height>200)
    args.items[0].height=height
    args.frame.h=height+80
    assert.deepEqual((await ctx.call('board_draw',{...args,dryRun:true})).warnings,[])
    const {frameId}=await ctx.call('board_draw',args)
    await ctx.paint()
    await checkTwice(ctx,frameId,view=>{
      const notes=view.of('note')
      assert.equal(notes[0].text,text)
      checkFit(view,notes)
    })
  }))

test('11.10 • measured branch labels have distinct straight paths',()=>
  exercise('payment',async ctx=>{
    const spec={frame:'Payment',nodes:{r:{shape:'diamond',text:'Payment result?'},m:'Show receipt',c:'Show error'},
      edges:[['r','m','Payment accepted'],['r','c','Payment declined']]}
    const {frameId}=await diagram(ctx,spec)
    await checkTwice(ctx,frameId,view=>{
      checkRoutes(view,spec)
      assert(view.of('arrow').every(e=>e.record.props.bend===0))
    })
  }))

test('11.11 • focus keeps the heading of a tall frame inside the canvas',()=>
  exercise('tall',async ctx=>{
    const {frameId}=await diagram(ctx,{frame:'Six steps',steps:['One','Two','Three','Four','Five','Six']})
    await checkTwice(ctx,frameId,async view=>{
      const title=await ctx.page.locator('.tl-frame-heading').first().evaluate(el=>{
        const {left,top,right,bottom}=el.getBoundingClientRect()
        return {left,top,right,bottom}
      })
      assert(contains(view.viewport,title),JSON.stringify(title))
      assert(!view.controls.some(c=>intersects(title,c)))
    })
  }))

test('11.12 • a long decision wraps without losing words',()=>
  exercise('long-question',async ctx=>{
    const text='Has the customer already confirmed the new delivery date and accepted the additional fees charged by the shipping company?'
    const {frameId,bounds}=await diagram(ctx,{frame:'Review',nodes:{a:'Start',b:{text,shape:'diamond'}},edges:[['a','b']]})
    assert(bounds.w<900)
    await checkTwice(ctx,frameId,view=>{
      const [decision]=view.of('geo').filter(s=>s.geo==='diamond')
      assert.equal(decision.text.replace(/\n/g,' '),text)
      assert(decision.lines.length>1)
      checkFit(view,[decision])
    })
  }))

test('11.13 • trimmed arrow label clears a neighboring card',()=>routeTest('trimmed',{
  frame:'Record',nodes:{n0:'Validate order 0',n1:'Store record 1',n2:'Send email 2',n3:{shape:'diamond',text:'Valid? 3'},
    n4:'Check inventory levels for the requested warehouse 4',n5:'Check inventory levels for the requested warehouse 5',
    n6:'Validate order 6',n7:'Open case 7'},
  edges:[['n0','n1','Yes'],['n0','n2'],['n0','n3','Already handled'],['n1','n4','No'],['n3','n5'],
    ['n3','n6','Yes'],['n5','n7','No'],['n1','n6'],['n2','n3','Timed out']]
}))
