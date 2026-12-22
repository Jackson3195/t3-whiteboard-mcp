// Extract the exact shipped baseline for each side. Hooks are applied only
// inside disposable directories, never to the installed server or bundle.
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync,copyFileSync,symlinkSync} from 'node:fs'
import {resolve} from 'node:path'
export const baseline='f40dbedcf759b9490c89bc36d622a49edc41a4a6'
const root=resolve(import.meta.dirname,'../..')
export async function stage(after,run) {
  mkdirSync(resolve(root,'.build'),{recursive:true})
  const dir=mkdtempSync(resolve(root,'.build/v016-'))
  function hook(path,from,to) {
    const file=resolve(dir,path), raw=readFileSync(file,'utf8')
    if(raw.split(from).length!==2) throw Error('Unexpected source: '+from)
    writeFileSync(file,raw.replace(from,()=>to))
  }
  try {
    const data=execFileSync('git',['archive',baseline,'editor','server','shared','scripts','package.json','review/v010/lab.mjs'],{cwd:root})
    execFileSync('tar',['-xf','-'],{cwd:dir,input:data})
    symlinkSync(resolve(root,'node_modules'),resolve(dir,'node_modules'),'dir')
    hook('editor/main.jsx','setEditor(ed);','setEditor(ed); window.spikeEditor=ed;')
    hook('editor/main.jsx','<Tldraw key=','<Tldraw hideUi key=')
    if(after) {
      copyFileSync(resolve(import.meta.dirname,'candidate.mjs'),resolve(dir,'server/candidate.mjs'))
      hook('server/session.mjs','function registerBoards(', "import {register} from './candidate.mjs'\nfunction registerBoards(")
      hook('server/session.mjs','  registerDiagram(tool,','  if(panels) register(tool,documents,thread,panels,id);\n  registerDiagram(tool,')
      // Reuse the existing lane solver. A previous item's reserved box may
      // act as an anchor, but all items pass one final preflight and commit.
      const draw='server/draw.mjs'
      hook(draw,'items.length === 1 && i.x','items.every(v=>v.relative) && i.x')
      hook(draw,'const [{ relative: { anchor, side }, ...item }] = args.items;', 'const anchor = args.items[0].relative.anchor;')
      hook(draw,'  const a = boxes.get(anchor);',`  const placed = [];
  for(const {relative:{anchor:ref,side},...item} of args.items) {
  const a = boxes.get(ref);
  if(!a) throw Error("Unknown or forward anchor in this frame");`)
      hook(draw,'  return drawBatch(doc, pageId, { ...args, frameId:frame.id, fit:true, items:[{...item,x,y}] }, thread, panels);',`  placed.push({...item,x,y});
  boxes.set('@'+placed.length,target);
  }
  return drawBatch(doc,pageId,{...args,frameId:frame.id,fit:true,items:placed},thread,panels);`)
      // Check only pairs requiring movement. Carry forward the whole
      // moving chain's left-edge range, so small offsets cannot accumulate.
      hook('server/maintenance.mjs','  const prior = [], moves = [];',`  const limits = new Map(selected.map(s=>[s,[s.x,s.x]]))
  const prior = [], moves = [];`)
      hook('server/maintenance.mjs','      if (!across(before.get(upper),before.get(f)) || f.x !== upper.x',`      const edges=[...limits.get(upper),...limits.get(f)]
      const range=[Math.min(...edges),Math.max(...edges)]
      limits.set(f,range)
      const overlap=Math.min(f.x+f.props.w,upper.x+upper.props.w)-Math.max(f.x,upper.x)
      if (!across(before.get(upper),before.get(f)) || range[1]-range[0]>24 ||
          (f.x!==upper.x && overlap<0.9*Math.min(f.props.w,upper.props.w))`)
      hook('server/shapes.mjs','async function edit(', "import {remap} from './candidate.mjs'\nasync function edit(")
      hook('server/shapes.mjs','        const prefix = Math.max(...highlights);',`        if(replace && (lines.length!==previous.length || replace.find.includes('\\n'))) options.highlightLines=remap(original,code,replace,highlights);
        const prefix = Math.max(...highlights);`)
      hook('server/shapes.mjs','if (lines.length !== previous.length && (replace ||','if (!options.highlightLines && lines.length !== previous.length && (replace ||')
      hook('editor/frames.js','msg.moves.some(m => editor.getShape(m.id)?.parentId !== pageId)',
        'msg.moves.some(m => m.card ? (m.fresh ? !!editor.getShape(m.id) : editor.getShape(m.id)?.parentId !== m.card.parentId) || editor.getShape(m.card.parentId)?.parentId !== pageId : editor.getShape(m.id)?.parentId !== pageId)')
      const preview='editor/RepairPreview.jsx'
      hook(preview,'    if (!valid) {',`    if(valid && plan.moves[0]?.card){
      const node=editor.getContainer().querySelector('.tl-shape[data-shape-id="'+CSS.escape(plan.moves[0].id)+'"]');
      if(node){
        const opacity=node.style.opacity;
        node.style.opacity='0.28';
        return ()=>{node.style.opacity=opacity}
      }
    }
    if (!valid) {`)
      hook(preview,'}, [valid]);','}, [valid,plan]);')
      hook(preview,"editor.updateShapes(plan.moves.map(({id,x,y,w,h}) => ({id,type:'frame',x,y,props:{w,h}})));",`if(plan.moves[0]?.card) editor.run(()=>{
        editor.updateShapes(plan.moves.filter(m=>!m.fresh).map(m=>m.card));
        editor.createShapes(plan.moves.filter(m=>m.fresh).map(m=>m.card));
      });
      else editor.updateShapes(plan.moves.map(({id,x,y,w,h})=>({id,type:'frame',x,y,props:{w,h}})));`)
      hook(preview,'{rectangles.map(({id,...style}) => <div key={id} style={style}/>)}',`{rectangles.map(({id,...style},i) => {
          const m=plan.moves[i]; if(!m.card) return <div key={id} style={style}/>; const fresh=m.fresh, ink=fresh?'#087660':'#7043b4'
          return <div key={id} style={{...style,borderColor:ink,background:fresh?'#e5fbf3':'#f4efff',display:'grid',placeContent:'center',textAlign:'center',color:ink}}>
            <small style={{letterSpacing:1.2,fontWeight:700}}>{fresh?'ADD':'MOVE + EDIT · '+m.from}</small>
            <strong style={{fontSize:17,marginTop:7}}>{m.text}</strong></div>
      })}`)
      hook(preview,"{rectangles.length === 1 ? 'frame' : 'frames'}","changes")
    }
    execFileSync(process.execPath,['scripts/build-editor.mjs'],{cwd:dir})
    const {lab}=await import(resolve(dir,'review/v010/lab.mjs'))
    return await lab(run,1080)
  } finally {rmSync(dir,{recursive:true,force:true})}
}
