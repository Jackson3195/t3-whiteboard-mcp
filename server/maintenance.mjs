import { z } from 'zod';
import { frameGap } from '../shared/frame-spacing.mjs';
import { label } from '../shared/selection.mjs';
import { documentFor } from './document.mjs';
import { savedBox } from './layout.mjs';
import { frameRect, intersects, obstacles } from './placement.mjs';
import { measurer } from './measure-text.mjs';
import { checkBindings } from './frames.mjs';
import { problem } from './errors.mjs';

const across = (a,b) => a.x < b.x + b.w && b.x < a.x + a.w;
const byPosition = (a,b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);

function scope(doc, {frameIds, pageId}) {
  if (frameIds && new Set(frameIds).size !== frameIds.length) throw new Error('Duplicate frame ID.');
  const selected = frameIds?.map(id => doc.frame(id));
  const page = doc.target(pageId ?? selected?.[0].parentId).pageId;
  if (selected?.some(s => s.parentId !== page || s.rotation)) {
    throw new Error('Select unrotated top-level frames on one page.');
  }
  const peers = doc.children(page);
  const frames = peers.filter(s => s.type === 'frame' && !s.rotation).sort(byPosition);
  if ((selected ?? frames).length > 500) throw new Error('Select up to 500 frames.');
  return {page, peers, frames, selected:(selected ?? frames).slice().sort(byPosition)};
}

// All diagnostics are relative to a single saved revision. Report missing
// coverage separately so callers never mistake unknown geometry for a defect.
async function inspect(doc, args, panels, thread) {
  const {page, peers, frames, selected} = scope(doc, args);
  const issues = [], skipped = [], probes = [];
  let issueCount = 0, scanned = 0, unmeasured = 0;
  function skip(id) {
    if (++unmeasured <= 50) skipped.push(id);
  }
  function warn(kind, ids, extra) {
    if (issueCount++ < 100) issues.push({kind, ids, ...extra});
  }
  if (!args.frameIds) for (const s of peers) if (s.type !== 'frame' || s.rotation) skip(s.id);
  const chosen = new Set(selected);
  for (const f of selected) {
    const a = frameRect(f);
    for (const other of frames) {
      if (other === f || (chosen.has(other) && byPosition(other,f) < 0)) continue;
      const b = frameRect(other);
      if (!across(a,b)) {
        const gap = Math.max(a.x,b.x)-Math.min(a.x+a.w,b.x+b.w);
        if (gap < 80 && a.y < b.y+b.h && b.y < a.y+a.h) warn('column-gap',[f.id,other.id],{gap,recommended:80});
        continue;
      }
      const [upper,lower] = byPosition(f,other) < 0 ? [f,other] : [other,f];
      const gap = lower.y - upper.y - upper.props.h;
      if (gap < frameGap) warn(gap < 0 ? 'frame-overlap' : 'frame-gap',
        [upper.id,lower.id], {gap, recommended:frameGap});
    }
    const seen = [];
    for (const s of doc.children(f.id)) {
      if (++scanned > 5000) throw new Error('Inspect fewer frames at a time (5000 direct children per call).');
      if (s.rotation || !['note','geo','image','video'].includes(s.type)) { skip(s.id); continue; }
      const b = savedBox(s);
      if (b.x < 0 || b.y < 0 || b.x+b.w > a.w || b.y+b.h > a.h) warn('outside-frame',[f.id,s.id]);
      for (const [id,prev] of seen) if (intersects(b,prev)) warn('overlap',[id,s.id]);
      seen.push([s.id,b]);
      if (s.meta.whiteboardCode || !label(s)) continue;
      if (s.props.font !== 'sans' || s.props.scale !== 1 || (s.type === 'geo' && s.props.geo !== 'rectangle')) {
        skip(s.id);
        continue;
      }
      probes.push({s,b});
    }
  }
  if (probes.length) {
    // One batch keeps offline inspection to a single browser launch.
    const measure = measurer(panels,thread,doc,{savedOnly:true});
    try {
      const sizes = await measure(probes.map(({s,b}) => ({text:label(s), width:Math.max(1,b.w-32),
        size:{s:18,m:24,l:36,xl:44}[s.props.size]})));
      probes.forEach(({s,b},j) => {
        if (sizes[j].h+32 > b.h || b.w <= 32) warn('possible-text-clip',[s.id]);
      });
    } catch (error) {
      if (error.details?.error !== 'MEASUREMENT_UNAVAILABLE') throw error;
      for (const {s} of probes) skip(s.id);
    }
  }
  return {boardId:doc.boardId,revision:doc.revision,pageId:page,frames:selected.length,scanned,
    issueCount,issues,unmeasured,skipped};
}

function blocked(reason, ...ids) {
  throw problem('REPAIR_BLOCKED', reason, 'Review the listed shapes. Select only an aligned stack with room to grow.', {ids});
}

// Only a selected frame can grow or move. Freeze column membership before
// fitting so a newly wide frame cannot start a cascade into a different lane.
async function repair(doc, args, panels, thread) {
  const {page, peers, frames, selected} = scope(doc,args);
  const before = new Map(frames.map(f => [f,frameRect(f)]));
  // Track the full moving chain. Pairwise tolerance alone accepts a staircase.
  const spans = new Map(selected.map(f => [f,[f.x,f.x]]));
  const prior = [], moves = [];
  for (const f of selected) {
    doc.frame(f.id,true);
    const children = doc.children(f.id);
    checkBindings(doc,children,f.id);
    const boxes = await obstacles(doc,f.id,children,panels,thread);
    for (const [id,b] of boxes) {
      if (b.x < 0 || b.y < 0) blocked('Negative child inset.',f.id,id);
      if (b.x+b.w > f.props.w) f.props.w = b.x+b.w+40;
      if (b.y+b.h > f.props.h) f.props.h = b.y+b.h+40;
    }
    for (const upper of prior) {
      if (!across(frameRect(f),frameRect(upper)) || f.y >= upper.y+upper.props.h+frameGap) continue;
      const a = before.get(upper), b = before.get(f);
      const edges = [...spans.get(upper), ...spans.get(f)];
      const left = Math.min(...edges), right = Math.max(...edges);
      const overlap = Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
      if (a.y === b.y || right-left > 24 || overlap < 0.9*Math.min(a.w,b.w)) {
        blocked('Ambiguous stack or new column conflict.',upper.id,f.id);
      }
      spans.set(f,[left,right]);
      f.y = upper.y+upper.props.h+frameGap;
    }
    prior.push(f);
    const {y,w,h} = before.get(f);
    if (y === f.y && w === f.props.w && h === f.props.h) continue;
    if (Math.abs(f.y)>1e7 || Math.max(f.props.w,f.props.h)>100000) blocked('Canvas limits exceeded.',f.id);
    moves.push({id:f.id,...frameRect(f)});
  }
  const fixed = peers.filter(s => !selected.includes(s));
  const regions = moves.map(m => ({...m,y:m.y-frameGap,h:m.h+2*frameGap}));
  const others = await obstacles(doc,page,fixed,panels,thread,regions);
  for (const [id,b] of others) {
    const index = regions.findIndex(r => intersects(r,b));
    if (index >= 0) blocked('An unselected shape obstructs the repair.',moves[index].id,id);
  }
  const result = {pageId:page,moves,shapeIds:moves.map(m => m.id)};
  if (args.mode === 'preview' && moves.length) {
    if (!panels) throw new Error('Open a live whiteboard tab for a visual preview.');
    doc.unchanged();
    await panels.command(thread,args.panelId,{command:'previewRepair',boardId:doc.boardId,
      revision:doc.revision,pageId:page,moves});
  }
  if (args.mode === 'apply') return {...result,...(moves.length ? doc.commit() : doc.unchanged()),mode:args.mode};
  const {boardId,revision} = doc.unchanged();
  return {...result,boardId,revision,mode:args.mode,dryRun:true};
}

export function registerMaintenance(tool,store,thread,panels,id) {
  const frameIds = z.array(id).min(1).max(500);
  const common = {boardId:id.default('default'),pageId:id.optional()};
  tool('board_inspect','Read saved page frame gaps, overlaps, overflow and possible text clipping. Optional frameIds scope. Check unmeasured and issueCount for incomplete coverage.',{
    ...common,frameIds:frameIds.optional(),
  },args => inspect(documentFor(store,thread,args),args,panels,thread));
  tool('board_repair','Fit selected page frames and open tight vertical gaps within independent stacks (up to 24 units of drift). Default plan only. preview displays a local proposal in one viewer. apply saves once. Child overlaps and labels are untouched.',{
    ...common,expectedRevision:z.int().positive(),frameIds,
    mode:z.enum(['plan','preview','apply']).default('plan'),panelId:id.optional(),
  },args => repair(documentFor(store,thread,args),args,panels,thread),false);
}
