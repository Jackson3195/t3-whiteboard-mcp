// Loaded only from a temporary copy of server/. Test one transaction per
// request with the real MCP validation, preflight and optimistic save path.
import { z } from 'zod'
import { documentFor, validateReplacement, schema } from './document.mjs'
import { appendFrame, appendItems, drawingItems } from './draw.mjs'
import { preflight } from './preflight.mjs'
import { frameGap } from '../shared/frame-spacing.mjs'

function rect(s) {
  if (s.rotation || !['frame','geo','note','image','video'].includes(s.type))
    throw Error('NEEDS_MEASUREMENT '+s.id)
  const p = s.props
  const w = s.type === 'note' ? 200 * p.scale : p.w
  const h = s.type === 'note' ? (200+p.growY)*p.scale : p.h+(p.growY ?? 0)
  return { x:s.x, y:s.y, w, h }
}
const sameColumn = (a,b) => a.x < b.x+b.w && b.x < a.x+a.w
const intersects = (a,b) => sameColumn(a,b) && a.y < b.y+b.h && b.y < a.y+a.h
const maxSize = z.number().positive().max(100000)
const coord = z.number().min(-1e7).max(1e7)
const size = {w:maxSize,h:maxSize}
const position = z.strictObject({x:coord,y:coord})

export function relative(anchor,side,w,h) {
  const {x,y,w:aw,h:ah}=rect(anchor)
  return {
    above: {x,y:y-h-frameGap}, below: {x,y:y+ah+frameGap},
    leftOf: {x:x-w-80,y}, rightOf: {x:x+aw+80,y},
  }[side]
}

// Move only descendants of the growth in the vertical stack. A pre-existing
// tight gap in another column must not make its way into the write set.
function reflow(doc,frame,peers,old,allow,issues,measured) {
  const changed=[frame], moves=[]
  const origin=rect(frame)
  const expanded=old && (origin.h>old.h || origin.w>old.w)
  for (const s of [...peers].sort((a,b)=>a.y-b.y || a.x-b.x)) {
    if (s.id===frame.id || s.type!=='frame') continue
    const b=rect(s)
    let y=b.y
    for (const upper of changed) {
      const a=rect(upper)
      if (!sameColumn(a,b)) continue
      // An existing narrow gap above, or an unchanged bottom edge, is
      // outside the requested edit. Do not make old boards impossible to edit.
      if (upper===frame && old && sameColumn(old,b) &&
          (b.y+b.h<=old.y || (b.y>=old.y+old.h && a.h===old.h))) continue
      if (a.y>=b.y && upper===frame) {
        if (b.y+b.h+frameGap>a.y) issues.push((intersects(a,b)?'frame-overlap:':'frame-gap:')+s.id)
        continue
      }
      if (a.y+a.h+frameGap<=b.y) continue
      if (!allow || !expanded || b.y<old.y+old.h || (upper===frame && !sameColumn(old,b))) {
        issues.push((intersects(a,b)?'frame-overlap:':'frame-gap:')+s.id)
        continue
      }
      y=Math.max(y,a.y+a.h+frameGap)
    }
    if (y===b.y) continue
    if (doc.locations.get(s.id).locked) {
      issues.push('locked-frame:'+s.id)
      continue
    }
    // A wide intermediate frame can touch a second stack. Refuse to move
    // another column without clear intent.
    if (!sameColumn(origin,b)) {
      issues.push('cross-column:'+s.id)
      continue
    }
    moves.push({id:s.id,from:s.y,to:y})
    s.y=coord.parse(y)
    changed.push(s)
  }
  // Check loose obstacles again. A moving frame can overtake a loose card.
  for (const s of peers.filter(s=>s.type!=='frame')) {
    const loose = measured[s.id] ?? rect(s)
    if (changed.some(f=>{
      const r=rect(f)
      return intersects({...r,y:r.y-98,h:r.h+98},loose)
    })) issues.push('obstructed:'+s.id)
  }
  return moves
}

export function registerSpike(tool,store,thread,panels,id) {
  tool('spike_frame','Temporary frame experiment',{
    boardId:id, expectedRevision:z.int().positive(), frameId:id.optional(),
    create:z.strictObject({name:id,...size}).optional(),
    at:position.optional(), relative:z.strictObject({anchor:id,side:z.enum(['above','below','leftOf','rightOf'])}).optional(),
    items:drawingItems.optional(), grow:z.strictObject(size).optional(),
    reflow:z.boolean().default(false),dryRun:z.boolean().default(false)
  },async args=>{
    const {create,relative:rel,at,grow,items}=args
    const doc=documentFor(store,thread,args)
    let frame,old,pageId
    if (create) {
      if (!!at===!!rel || args.frameId || grow) throw Error('Use one placement')
      const anchor=rel && doc.frame(rel.anchor)
      if (anchor && !anchor.parentId.startsWith('page:')) throw Error('Page frames only')
      pageId=doc.target(anchor?.parentId).pageId
      const origin=at ?? relative(anchor,rel.side,create.w,create.h)
      frame=doc.records[appendFrame(doc,pageId,{...create,...position.parse(origin)})]
    } else {
      if (!args.frameId || rel || at || (!grow && !items)) throw Error('Specify a frame and changes')
      frame=doc.frame(args.frameId,true)
      old=rect(frame)
      pageId=doc.target(frame.parentId).pageId
      if (grow) {
        if (grow.w<old.w || grow.h<old.h) throw Error('Grow only')
        Object.assign(frame.props,grow)
      }
    }
    const issues=[]
    if (items) {
      const ids=appendItems(doc,frame.id,items)
      const added=ids.map(id=>doc.records[id])
      const existing=doc.children(frame.id)
      for (const s of added) {
        const b=rect(s)
        if (b.x<0 || b.y<0) issues.push('negative-inset')
        for (const sibling of existing) {
          if (intersects(b,rect(sibling))) issues.push('child-overlap:'+sibling.id)
        }
        frame.props.w=maxSize.parse(Math.max(frame.props.w,b.x+b.w+40))
        frame.props.h=maxSize.parse(Math.max(frame.props.h,b.y+b.h+40))
      }
      const checked=await preflight(doc,panels,thread,ids,frame.id)
      issues.push(...checked.warnings)
    }
    const peers=doc.children(pageId)
    const complex=peers.filter(s=>s.type!=='frame' && (s.rotation || !['geo','note','image','video'].includes(s.type)))
    let measured={}
    if (complex.length) {
      const panel=panels.active(thread).find(p=>p.boardId===doc.boardId)
      if (!panel) throw Error('NEEDS_MEASUREMENT')
      const {value}=await panels.command(thread,panel.panelId,{
        command:'measure',boardId:doc.boardId,revision:doc.revision,parentId:pageId,pageId,
        shapeIds:complex.map(s=>s.id)
      })
      const dim=z.number().nonnegative()
      measured=z.record(z.string(),position.extend({w:dim,h:dim})).parse(value)
    }
    // Left/above placement must use the final size after fitting the children.
    if (rel) Object.assign(frame,position.parse(relative(doc.frame(rel.anchor),rel.side,frame.props.w,frame.props.h)))
    const moves=reflow(doc,frame,peers,old,args.reflow,issues,measured)
    const report={bounds:rect(frame),moves,issues:[...new Set(issues)]}
    validateReplacement({store:doc.records,schema:schema.serialize()})
    if (args.dryRun) return {...doc.unchanged(),...report}
    if (issues.length) throw Error('BLOCKED '+report.issues.join(', '))
    if (old && !items && old.w===frame.props.w && old.h===frame.props.h)
      return {...doc.unchanged(),...report}
    return {...doc.commit(),...report,frameId:frame.id}
  },false)
}
