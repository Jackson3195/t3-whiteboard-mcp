import {test} from 'node:test'
import assert from 'node:assert/strict'
import {auth,todo} from '../v010/cases.mjs'
import {flow,sequence} from '../v010/lab.mjs'
import {exercise,draw,focus,reload,scene,checkTwice,checkFit,checkGraph,sorted} from './render.mjs'

const paragraph='Receive the request and validate each of the mandatory fields before continuing to the next step'
const longNote='Keep the complete identifier and preserve every attendee, then notify the organiser about the change and log it for audit purposes. Retry later if the calendar is not available now.'.slice(0,178)

async function rectangle(ctx,text,plan) {
  const spec={frame:'Intake',nodes:{a:text,b:'Approve'},edges:[['a','b']]}
  const {frameId}=plan ? await draw(ctx,plan) : await ctx.call('board_diagram',{
    expectedRevision:1,frame:spec.frame,diagram:{steps:[text,'Approve']}
  })
  assert.equal(ctx.read().revision,2)
  await ctx.paint()
  await checkTwice(ctx,frameId,view=>{
    checkGraph(view,spec)
    assert(view.of('geo').every(c=>c.geo==='rectangle'))
    checkFit(view,view.of('geo'))
  })
}

async function implementation(ctx,spec,plan) {
  const {frame,...diagram}=spec
  const {frameId}=plan ? await draw(ctx,plan) : await ctx.call('board_diagram',{expectedRevision:1,frame,diagram})
  assert.equal(ctx.read().revision,2)
  await ctx.paint()
  await checkTwice(ctx,frameId,view=>{
    const notes=view.of('note'), headings=view.of('text').sort((a,b)=>a.box.left-b.box.left)
    const messages=spec.phases.flatMap(p=>p.messages.map(m=>m[2]))
    assert.deepEqual(sorted(view.of('arrow').map(a=>a.text).filter(Boolean)),sorted(messages))
    assert.deepEqual(headings.map(h=>h.text),spec.workstreams)
    assert.deepEqual(sorted(notes.map(n=>n.text)),sorted(spec.phases.flatMap(p=>p.notes)))
    checkFit(view,[...headings,...notes])
    const middle=b=>(b.top+b.bottom)/2
    for(const phase of spec.phases){
      const marker=view.of('geo').find(c=>c.text===phase.name)
      assert(marker,'Missing phase '+phase.name)
      const row=notes.filter(n=>Math.abs(middle(n.box)-middle(marker.box))<=1)
        .sort((a,b)=>a.box.left-b.box.left)
      assert.deepEqual(row.map(n=>n.text),phase.notes,'Misaligned phase '+phase.name)
      row.forEach((n,i)=>{
        const h=headings[i].box
        assert(h.bottom<=n.box.top && h.right>n.box.left && h.left<n.box.right,'Heading misses its column')
      })
    }
  })
}

test('control: short labels, stickies and headings fit',async()=>{
  await exercise('short-box',ctx=>rectangle(ctx,'Receive'))
  await exercise('short-plan',ctx=>implementation(ctx,todo))
})

// Hand-spaced controls use the same difficult content. No candidate
// under test receives these geometry corrections.
test('control: adequate room fits the original long text and preserves phase alignment',async()=>{
  const plan=flow({frame:'Intake',nodes:{a:paragraph,b:'Approve'},edges:[['a','b']]})
  plan.items[0].y=40
  plan.items[0].h=240
  await exercise('roomy-box',ctx=>rectangle(ctx,paragraph,plan))

  const spec=structuredClone(todo)
  spec.workstreams=['Mobile application','Backend services']
  for(const p of spec.phases)p.notes[0]=longNote
  const layout=sequence(spec)
  layout.frame.w+=440
  layout.frame.h+=400
  layout.decorate=shapes=>{
    for(const s of shapes){
      if(['text','note'].includes(s.type)&&s.x===1520)s.x+=200
      if(s.type==='note'){
        const extra=s.x===1296 ? 180 : 0
        s.props.growY=extra
        s.y+=(s.y===116 ? 100 : 300)-extra/2
      }
      if(s.type==='geo'&&s.props.color==='violet')s.y+=s.y<300 ? 100 : 300
      if(s.type==='arrow'){
        if(s.props.dash==='dotted')s.props.end.y+=400
        else s.y+=s.y<300 ? 100 : 300
      }
    }
  }
  await exercise('roomy-plan',ctx=>implementation(ctx,spec,layout))
})

test('10.1 • rectangle keeps long text inside the box and frame',()=>
  exercise('long-box',ctx=>rectangle(ctx,paragraph)))

test('10.2 • two 178-character notes stay inside their own rows',()=>{
  const input=structuredClone(todo)
  for(const p of input.phases)p.notes[0]=longNote
  return exercise('long-notes',ctx=>implementation(ctx,input))
})

test('10.3a • adjacent headings stay separate even when the second one fits the frame',()=>
  exercise('overlap-headings',ctx=>implementation(ctx,{...todo,workstreams:['Mobile application','API']})))

test('10.3b • both long headings stay inside the frame above the correct notes',()=>
  exercise('long-headings',ctx=>implementation(ctx,{...todo,workstreams:['Mobile application','Backend services']})))

const save=page=>page.getByRole('button',{name:'Save',exact:true})

test('control: reproduce unwanted edits by omitting arrow stacking normalization',()=>
  exercise('old-binding-order',async ctx=>{
    await draw(ctx,flow(auth,false))
    await ctx.page.getByText(/Unsaved/).first().waitFor()
    assert(await save(ctx.page).isEnabled())
    await assert.rejects(ctx.call('board_read',{scope:'selection'}),/unsaved/i)
  }))

test('10.4 • bindings stay clean and editable on create, move and reload',()=>
  exercise('bindings',async ctx=>{
    // Keep the fixture's positions and bend. All bindings and shape ordering
    // must now be supplied by the shipping tool.
    const plan=flow(auth)
    const items=Object.keys(auth.nodes).map((key,i)=>({...plan.items[i],key,geo:auth.nodes[key].shape}))
    for(const [from,to,text] of auth.edges) items.push({type:'connector',from,to,text,bend:text==='Retry'?220:0})
    const {frameId}=await ctx.call('board_draw',{expectedRevision:1,frame:{...plan.frame,x:0,y:0},items})
    await ctx.paint()
    const verify=async revision=>{
      await focus(ctx,frameId)
      const view=await scene(ctx,frameId)
      const edges=checkGraph(view,auth)
      for(const e of edges){
        for(const [point,card] of [[e.points[0],e.start],[e.points.at(-1),e.end]]){
          const [x,y]=point, b=card.box
          const distance=Math.hypot(Math.max(0,b.left-x,x-b.right),Math.max(0,b.top-y,y-b.bottom))
          assert(distance<=24,'Detached rendered terminal on '+e.text)
        }
      }
      assert(await save(ctx.page).isDisabled())
      assert.equal((await ctx.call('board_read',{scope:'selection'})).revision,revision)
      assert.equal(ctx.read().revision,revision)
      return edges.find(e=>e.text==='Retry')
    }
    const before=await verify(2)
    // A second agent write must succeed without a manual Save or Reload.
    await ctx.call('board_move',{expectedRevision:2,shapeIds:[before.start.id],dx:65,dy:0})
    await ctx.paint()
    const moved=await verify(3)
    assert.equal(moved.start.record.x,before.start.record.x+65)
    assert.notDeepEqual(moved.points[0],before.points[0],'Rendered arrow did not follow moved endpoint')
    await reload(ctx)
    const restored=await verify(3)
    assert.equal(restored.start.id,before.start.id)
    assert.equal(restored.start.record.x,moved.start.record.x)
  }))

test('10.5 • measured comparison preserves long cells, bindings and equal row heights', ()=>
  exercise('comparison',async ctx=>{
    const rows=[[paragraph,'Accept'],['Under review','TOKEN_'.repeat(18)+'\n\nRecheck']]
    const {frameId}=await ctx.call('board_diagram',{expectedRevision:1,frame:'Compare',diagram:{
      title:'Release decision',columns:[{width:260},{width:220}],arrows:true,rows
    }})
    await ctx.paint()
    await checkTwice(ctx,frameId,view=>{
      const cards=view.of('geo')
      checkFit(view,[...cards,...view.of('text')])
      checkGraph(view,{nodes:{a:rows[0][0],b:rows[0][1],c:rows[1][0],d:rows[1][1]},edges:[['a','b'],['c','d']]})
      for(const row of rows){
        const [a,b]=row.map(text=>cards.find(c=>c.text===text).record)
        assert.equal(a.y,b.y)
        assert.equal(a.props.h,b.props.h)
      }
    })
  }))
