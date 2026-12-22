// Both sides come from the same immutable source. Never rebuild the live bundle.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, symlinkSync } from 'node:fs'
import { resolve } from 'node:path'

export const baseline = 'd54c29fe6f675bb440edbee82a258a012ea5928c'
const root = resolve(import.meta.dirname, '../..')
export async function stage(after, run, {guarded=true}={}) {
  mkdirSync(resolve(root,'.build'),{recursive:true})
  const dir = mkdtempSync(resolve(root,'.build/v015-'))
  function hook(path, from, to) {
    const file = resolve(dir,path)
    const raw = readFileSync(file,'utf8')
    if (raw.split(from).length !== 2) throw Error('Staging hook drift: '+from)
    writeFileSync(file,raw.replace(from,()=>to))
  }
  try {
    const archive = execFileSync('git',['archive',baseline,'editor','server','shared','scripts','package.json',
      'review/v010/lab.mjs'], {cwd:root})
    execFileSync('tar',['-xf','-'],{cwd:dir,input:archive})
    symlinkSync(resolve(root,'node_modules'),resolve(dir,'node_modules'),'dir')
    hook('editor/main.jsx','setEditor(ed);','setEditor(ed); window.spikeEditor=ed;')
    hook('editor/main.jsx','<Tldraw key=', '<Tldraw hideUi key=')
    if(after) {
      for(const path of ['server/spike.mjs','editor/ghost.js'])
        copyFileSync(resolve(import.meta.dirname,path.split('/')[1]),resolve(dir,path))
      if(!guarded) hook('server/spike.mjs','const guard = true','const guard = false')
      hook('server/session.mjs','function registerBoards(', "import { register } from './spike.mjs'\nfunction registerBoards(")
      hook('server/session.mjs','  const activity = panels &&','  if (panels) register(tool,documents,thread,panels,id);\n  const activity = panels &&')
      hook('server/diagram.mjs','const sequence =','export const sequence =')
      hook('server/diagram.mjs','async function planSequence','export async function planSequence')
      hook('server/diagram.mjs','    const ids = appendItems(doc, frameId, plan.items);',`    const ids = appendItems(doc, frameId, plan.items);
    if (spec.phases) {
      const { stamp } = await import('./spike.mjs')
      stamp(doc,frameId,spec,ids)
    }`)
      hook('server/shapes.mjs','async function edit(', 'export async function edit(')
      hook('editor/frames.js','export function frameCommands()', "import { preview } from './ghost.js'\nexport function frameCommands()")
      hook('editor/frames.js','function check() {','function check(apply = false) {')
      hook('editor/frames.js','!connected() || Date.now() >= deadline','!connected() || (!apply && Date.now() >= deadline)')
      hook('editor/frames.js','    const editor = check();',`    const editor = check();
    if(msg.command==='preview') return preview(editor,msg,()=>check(true)===editor && current.board.revision===revision,
      ${guarded} ? ()=>current.editor===editor && current.board.boardId===boardId && current.board.revision===revision && current.remote<=revision : null);`)
      hook('editor/Presence.jsx','  function jump(event)',`  const [follow, setFollow] = useState(false);
  const latest = events.at(-1)
  useLayoutEffect(()=>{
    if (follow && visible && latest?.state==='working' && latest.revision<=board.revision) jump(latest)
    if (!follow || !${guarded}) return
    const {x,y,z}=editor.getCamera()
    return editor.store.listen(()=>{
      const now=editor.getCamera()
      if (now.x!==x || now.y!==y || now.z!==z) setFollow(false)
    },{scope:'session'})
  },[latest,follow,visible${guarded?'':',board.revision'}])
  function jump(event)`)
      hook('editor/Presence.jsx','    {items.map(',`    {visible && <button style={{position:'absolute',bottom:16,right:130,pointerEvents:'auto',padding:10,
      color:'white',background:'#423580',borderRadius:8}} aria-pressed={follow}
      onClick={()=>setFollow(!follow)}>Follow agent · {follow?'On':'Off'}</button>}
    {items.map(`)
      hook('editor/Presence.jsx',"const text = event.agent + ' · ' + event.label;",`const names=event.shapeIds?.map(id=>editor.getShape(id)?.props.name).filter(Boolean)
      const detail=names?.length ? event.label+' · '+names.join(', ') : event.label
      const text=event.agent+' · '+detail;`)
      hook('editor/Presence.jsx','<span>{event.label}</span>','<span>{detail}</span>')
    }
    execFileSync(process.execPath,['scripts/build-editor.mjs'],{cwd:dir,stdio:'inherit'})
    const {lab} = await import(resolve(dir,'review/v010/lab.mjs'))
    await lab(run,1100)
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
