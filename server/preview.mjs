import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { documentFor, indexDocument } from './document.mjs';
import { savedBox } from './layout.mjs';
import { obstacles, intersects } from './placement.mjs';
import { measurer } from './measure-text.mjs';
import { label } from '../shared/selection.mjs';

export const previewFields = {
  preview: z.boolean().optional().describe('Show a local proposal in one panel for unbound cards inside one page frame. No save.'),
  panelId: z.string().min(1).max(256).optional(),
};

// A preview gets the same validated operation, with no access to a real
// commit. No server-side approval handle survives Dismiss or disconnection.
export async function withPreview(store, thread, panels, args, run) {
  if (!args.preview) {
    if (args.panelId) throw new Error('panelId requires preview:true.');
    return run(store);
  }
  if (!panels || !args.expectedRevision || args.frame || args.reflow || args.dryRun) {
    throw new Error('Preview requires a live viewer, a saved board and no new frame, reflow or dryRun.');
  }
  const base = documentFor(store,thread,args);
  const {boardId,revision} = base;
  let staged;
  await run({...store,update(_, {snapshot}) {
    staged = indexDocument(snapshot);
    return {boardId,revision};
  }});
  base.unchanged();
  const result = {boardId,revision,preview:true,dryRun:true};
  if (!staged) return {...result,unchanged:true};
  const changes = staged.shapes.filter(s=>!isDeepStrictEqual(s,base.records[s.id]));
  if (!changes.length) return {...result,unchanged:true};
  const cards = changes.filter(s=>s.type!=='frame');
  const parent = cards[0]?.parentId;
  const frame = staged.records[parent];
  if (frame?.type !== 'frame' || frame.rotation || !frame.parentId.startsWith('page:') ||
      changes.some(s=>s!==frame && s.parentId!==parent) || cards.length>100) {
    throw new Error('Preview up to 100 cards inside one existing unrotated page frame.');
  }
  base.frame(parent,true);
  const ids = new Set(changes.map(s=>s.id));
  if (staged.bindings.some(b=>ids.has(b.fromId)||ids.has(b.toId))) {
    throw new Error('Preview cannot move or edit bound shapes.');
  }
  const boxes = cards.map(s=>{
    const p = s.props;
    if (s.rotation || !(s.type==='note' || (s.type==='geo' && p.geo==='rectangle')) ||
        p.scale!==1 || (!s.meta.whiteboardCode && p.font!=='sans')) {
      throw new Error('Preview supports unrotated standard rectangles, code and notes.');
    }
    return savedBox(s);
  });
  const fixed = base.children(parent).filter(s=>!ids.has(s.id));
  const occupied = await obstacles(base,parent,fixed,panels,thread,boxes);
  const requests = [], measured = [];
  const moves = cards.map((card,i)=>{
    const b = boxes[i], prev = base.records[card.id];
    if (b.x<0 || b.y<0 || b.x+b.w>frame.props.w || b.y+b.h>frame.props.h ||
        [...occupied.values()].some(r=>intersects(b,r))) {
      throw new Error('Preview would overlap a sibling or extend outside the frame.');
    }
    occupied.set(card.id,b);
    const text = label(card);
    if (text && !card.meta.whiteboardCode) {
      requests.push({text,width:Math.max(1,b.w-32),size:{s:18,m:24,l:36,xl:44}[card.props.size]});
      measured.push(b);
    }
    const kind = !prev ? 'Add' : prev.x!==card.x || prev.y!==card.y ? 'Move' : 'Edit';
    return {...b,x:frame.x+b.x,y:frame.y+b.y,id:card.id,kind,card};
  });
  if (requests.length) {
    const sizes = await measurer(panels,thread,base)(requests);
    if (sizes.some(({h},i)=>measured[i].w<=32 || h+32>measured[i].h)) {
      throw new Error('Preview text may clip. Increase the card size first.');
    }
  }
  if (ids.has(parent)) {
    const old = base.records[parent];
    if (old.x!==frame.x || old.y!==frame.y || old.props.w>frame.props.w || old.props.h>frame.props.h) {
      throw new Error('Only parent frame growth can accompany a preview.');
    }
    moves.unshift({id:parent,...savedBox(frame),kind:'Grow',card:frame});
  }
  if (Buffer.byteLength(JSON.stringify(moves))>1024*1024) throw new Error('Preview exceeds 1 MiB. Split the request.');
  base.unchanged();
  await panels.command(thread,args.panelId,{command:'previewContent',boardId,revision,pageId:frame.parentId,moves});
  base.unchanged();
  return {...result,frameId:parent,changes:moves.map(({id,kind})=>({id,kind}))};
}
