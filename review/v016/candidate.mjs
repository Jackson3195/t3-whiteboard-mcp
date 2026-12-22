// Disposable prototypes registered only by stage.mjs.
import {z} from 'zod'
import {isDeepStrictEqual} from 'node:util'
import {toRichText} from '@tldraw/tlschema'
import {documentFor} from './document.mjs'
import {appendItems,drawingItems} from './draw.mjs'
import {readBoard} from './read.mjs'
import {label} from '../shared/selection.mjs'
import {preflight} from './preflight.mjs'
import {intersects} from './placement.mjs'

// An exact, unique replace identifies one interval, even with duplicate
// source lines elsewhere. Never infer continuity inside the replaced span.
export function remap(source,next,{find,replacement},numbers) {
  const at=source.indexOf(find), stop=at+find.length
  const starts=[0,...Array.from(source.matchAll(/\n/g),m=>m.index+1)]
  const lines=next.split('\n')
  const shift=replacement.split('\n').length-find.split('\n').length
  return numbers.map(n=>{
    const start=starts[n-1],end=(starts[n]??source.length+1)-1
    const to=start>=stop?n+shift:end<at?n:null
    if(!to || start===undefined || lines[to-1]!==source.slice(start,end)) throw Error('Ambiguous highlight. Supply highlightLines.')
    return to
  })
}

function changes(store,thread,{boardId,since,revision}) {
  const read=revision=>readBoard(store,thread,null,{boardId,revision,compact:true})
  const now=read(revision)
  if(since>now.revision) throw Error('Base revision is newer than target')
  const base=read(since)
  const result={boardId,since,revision:now.revision,name:now.name}
  for(const key of ['pages','shapes','bindings']) {
    const old=new Map(base[key].map(x=>[x.id,x]))
    const upsert=now[key].filter(row=>{
      const changed=!isDeepStrictEqual(row,old.get(row.id))
      old.delete(row.id)
      return changed
    })
    if(old.size||upsert.length) result[key]={upsert,remove:[...old.keys()]}
  }
  return result
}

export function register(tool,store,thread,panels,id) {
  const positive=z.int().positive()
  tool('changes16','Compare two compact projections by ID',{boardId:id,since:positive,revision:positive.optional()},
    args=>changes(store,thread,args))
  // Narrow scope: one move + rename and one new box, in a flat frame.
  const text=z.string().min(1).max(24)
  const pos={x:z.int().nonnegative(),y:z.int().nonnegative(),text}
  tool('preview16','Preview two rectangles',{boardId:id,expectedRevision:positive,shapeId:id,
    move:z.strictObject(pos),add:z.strictObject(pos)},async args=>{
    const doc=documentFor(store,thread,args)
    const card=doc.shape(args.shapeId,true), frame=doc.frame(card.parentId,true)
    const pageId=frame.parentId
    if(!pageId.startsWith('page:')||frame.rotation||doc.children(frame.id).some(s=>
      s.type!=='geo'||s.props.geo!=='rectangle'||s.rotation||s.props.growY||s.meta.whiteboardCode)||
      Object.values(doc.records).some(r=>r.typeName==='binding')) throw Error('Flat unbound rectangles only')
    const from=label(card)
    card.x=args.move.x
    card.y=args.move.y
    card.props.richText=toRichText(args.move.text)
    const [added]=appendItems(doc,frame.id,drawingItems.parse([{type:'box',w:240,h:100,...args.add}]))
    const boxes=[...doc.children(frame.id),doc.records[added]].map(s=>({x:s.x,y:s.y,w:s.props.w,h:s.props.h}))
    for(const [i,b] of boxes.entries()) if(b.x+b.w>frame.props.w||b.y+b.h>frame.props.h||
      boxes.slice(i+1).some(a=>intersects(a,b))) throw Error('Outside or overlapping cards')
    if(card.props.font!=='sans'||card.props.size!=='s'||card.props.scale!==1) throw Error('Use standard cards')
    const check=await preflight(doc,panels,thread,[card.id,added],frame.id,false)
    if(check.warnings.length) throw Error(check.warnings.join(', '))
    const moves=[card,doc.records[added]].map((s,i)=>({id:s.id,card:s,from,fresh:i===1,
      x:frame.x+s.x,y:frame.y+s.y,w:s.props.w,h:s.props.h,text:i?args.add.text:args.move.text}))
    const {boardId,revision}=doc.unchanged()
    await panels.command(thread,undefined,{command:'previewRepair',boardId,revision,pageId,moves})
    return {...doc.unchanged(),count:moves.length}
  },false)
}
