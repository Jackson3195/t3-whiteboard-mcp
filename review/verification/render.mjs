// Keep rendered measurements independent of production layout and routing.
// Only the hand-adjusted controls need the experimental staging adapter.
import assert from 'node:assert/strict'
import { mkdirSync, rmSync } from 'node:fs'
import { lab, stage } from '../v010/lab.mjs'
import { label } from '../../shared/selection.mjs'

export function exercise(name, run, width) {
  const out = '.build/verification'
  const path = out+'/'+name+'.png'
  rmSync(path,{force:true})
  return lab(async open => {
    const ctx = await open(name)
    try {
      await run(ctx)
    } catch (err) {
      mkdirSync(out, {recursive:true})
      await ctx.page.screenshot({path}).catch(()=>{})
      throw err
    }
  }, width)
}

export async function draw(ctx, plan) {
  const result = await stage(ctx, plan, 1).commit()
  assert.equal(result.revision, 2)
  await ctx.paint()
  return result
}

export async function focus(ctx, frameId) {
  await ctx.call('frame_focus', {frameId})
  await ctx.paint()
}

export async function reload(ctx) {
  await ctx.page.reload()
  await ctx.page.locator('.tl-canvas').first().waitFor()
  await ctx.paint()
}

// Browser-side oracle. Text node ranges give the actual line fragments,
// including overflow hidden by the ancestor clip. SVG vectors in the store
// can be stale for bound arrows, so sample the live shaft in screen space.
function measure() {
  const rect = node => {
    const {left,top,right,bottom} = node.getBoundingClientRect()
    return {left,top,right,bottom}
  }
  const shapes = {}
  for (const el of document.querySelectorAll('.tl-shape[data-shape-id]')) {
    const item = {box:rect(el), lines:[]}
    shapes[el.dataset.shapeId] = item
    const text = el.querySelector('.tl-text-content')
    if (text) {
      item.text = text.innerText
      item.font = parseFloat(getComputedStyle(text).fontSize)
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      while (walker.nextNode()) {
        range.selectNodeContents(walker.currentNode)
        for (const {left,top,right,bottom} of range.getClientRects()) {
          if (right > left && bottom > top) item.lines.push({left,top,right,bottom})
        }
      }
    }
    if (el.dataset.shapeType === 'arrow') {
      const path = el.querySelector('svg > g > g path')
      if (!path) throw Error('Missing connector shaft')
      const matrix = path.getScreenCTM()
      item.stroke = parseFloat(getComputedStyle(path).strokeWidth)*Math.hypot(matrix.a,matrix.b)
      const len = path.getTotalLength()
      const count = Math.ceil(len * Math.hypot(matrix.a, matrix.b) * 2)
      if (!count || count > 20000) throw Error('Unexpected path length')
      item.points = Array.from({length:count+1}, (_,i) => {
        const {x,y} = path.getPointAtLength(len*i/count).matrixTransform(matrix)
        return [x,y]
      })
    }
  }
  const controls = [...document.querySelectorAll(
    '.bar,.tlui-menu-zone,[data-testid="style.panel"],.tlui-toolbar,.tlui-main-toolbar__tools'
  )].filter(e=>e.offsetWidth && e.offsetHeight).map(rect)
  return {shapes,controls,viewport:rect(document.querySelector('.tl-canvas'))}
}

export const intersects = (a,b) => a.left < b.right && a.right > b.left &&
  a.top < b.bottom && a.bottom > b.top
export const corners = b => [[b.left,b.top],[b.right,b.top],[b.left,b.bottom],[b.right,b.bottom]]
export function inside([x,y], b, diamond = false) {
  if (!diamond) return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
  return Math.abs(2*x-b.left-b.right)/(b.right-b.left) +
    Math.abs(2*y-b.top-b.bottom)/(b.bottom-b.top) <= 1
}
export const contains = (outer,inner,diamond) => corners(inner).every(p=>inside(p,outer,diamond))
export const key = a => JSON.stringify(a)
export const sorted = rows => rows.map(key).sort()

export async function scene(ctx, frameId) {
  const {shapes,controls,viewport} = await ctx.page.evaluate(measure)
  const records = Object.values(ctx.read().snapshot.store)
  const recordsOf = type => records.filter(r=>r.typeName===type)
  const bound = recordsOf('binding')
  const frame = shapes[frameId]?.box
  assert(frame && frame.right>frame.left && frame.bottom>frame.top, 'Missing frame')
  const children = recordsOf('shape').filter(s=>s.id!==frameId).map(s=>{
    const expected = label(s)
    assert.equal(s.parentId,frameId,'Shape outside frame hierarchy')
    const item = shapes[s.id]
    assert(item,'Unrendered '+s.type+' '+expected)
    if (s.type!=='arrow') assert(contains(frame,item.box),'Shape escapes frame: '+expected)
    if (expected) {
      assert(item.lines.length>0,'Missing text for '+expected)
      assert.equal(item.text.replace(/\s+/g,' '), expected.replace(/\s+/g,' '),'Lost text')
      assert(item.font >= ({geo:18,note:18,text:36,arrow:20})[s.type], 'Reduced font for '+expected)
    }
    return {...item, text:expected, id:s.id, type:s.type, geo:s.props.geo, record:s}
  })
  const of = type=>children.filter(c=>c.type===type)
  return {frame,children,of,bound,controls,viewport}
}

export async function checkTwice(ctx, frameId, verify) {
  const saved = ctx.read()
  for (const state of ['live','reloaded']) {
    if (state==='reloaded') await reload(ctx)
    await focus(ctx,frameId)
    const view = await scene(ctx,frameId)
    await verify(view,state)
    assert.deepEqual(ctx.read(),saved,'Read or focus mutated saved data')
    assert(await ctx.page.getByRole('button',{name:'Save',exact:true}).isDisabled(),state+' draft')
  }
}

export function checkFit(view, targets) {
  assert(targets.length,'No targets measured')
  for (const s of targets) {
    assert(s.lines.length>0,'Missing label')
    for (const line of s.lines) {
      assert(contains(s.box,line,s.geo==='diamond'),'Line outside '+(s.geo||s.type)+': '+s.text)
    }
    for (const other of view.children) {
      if (other!==s && other.type!=='arrow') {
        assert(!intersects(s.box,other.box),'Overlapping shapes: '+s.text+' / '+other.text)
      }
    }
  }
}

export function checkGraph(view, spec) {
  const cards = view.of('geo')
  const edges = view.of('arrow')
  const names = Object.fromEntries(Object.entries(spec.nodes).map(([k,v])=>[k,v.text??v]))
  assert.deepEqual(sorted(cards.map(c=>c.text)),sorted(Object.values(names)))
  assert.equal(view.bound.length,2*spec.edges.length)
  const actual = edges.map(e=>{
    for(const terminal of ['start','end']) {
      const binding = view.bound.filter(b=>b.fromId===e.id && b.props.terminal===terminal)
      assert.equal(binding.length,1,'Expected a native '+terminal+' binding')
      e[terminal] = cards.find(c=>c.id===binding[0].toId)
      assert(e[terminal],'Missing endpoint')
    }
    return [e.start.text,e.end.text,e.text]
  })
  assert.deepEqual(sorted(actual),sorted(spec.edges.map(([a,b,t=''])=>[names[a],names[b],t])))
  return edges
}

export function checkRoutes(view,spec) {
  const edges=checkGraph(view,spec)
  for(const e of edges){
    const name=e.text || e.start.text+' → '+e.end.text
    assert(e.points.every(p=>inside(p,view.frame)),'Route outside frame: '+name)
    assert(e.lines.every(line=>contains(view.frame,line)),'Label outside frame: '+name)
    for(const card of view.of('geo')){
      if(card!==e.start && card!==e.end) {
        assert(!e.points.some(p=>inside(p,card.box,card.geo==='diamond')),name+' intersects '+card.text)
      }
      assert(!e.lines.some(line=>intersects(line,card.box)),name+' label overlaps '+card.text)
    }
    for(const other of edges){
      if(e===other)continue
      assert(!e.lines.some(line=>other.lines.some(l=>intersects(line,l))),
        'Stacked labels: '+name+' and '+other.text)
      if(e.start===other.start && e.end===other.end){
        const mid=edge=>edge.points[Math.floor(edge.points.length/2)]
        const [x,y]=mid(e), [u,v]=mid(other)
        assert(Math.hypot(x-u,y-v)>(e.stroke+other.stroke)/2,'Parallel arrows share a lane: '+name)
      }
    }
  }
}
