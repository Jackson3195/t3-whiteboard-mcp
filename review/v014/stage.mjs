import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname,'../..')
export const baseline = '0bb576683668798e8ef70438c60fc2ad88203ec1'

export async function staged(candidate, run) {
  mkdirSync(resolve(root,'.build'),{recursive:true})
  const dir = mkdtempSync(resolve(root,'.build/frame-spike-'))
  const file = path => resolve(dir,path)
  function hook(path, from, to) {
    const text = readFileSync(file(path),'utf8')
    if (text.split(from).length !== 2) throw Error('Check staging hook '+path)
    writeFileSync(file(path),text.replace(from,()=>to))
  }
  try {
    const paths = ['server','shared','editor','scripts','package.json','review/v010/lab.mjs']
    if (candidate) {
      for (const part of paths) cpSync(resolve(root,part),file(part),{recursive:true})
      cpSync(resolve(import.meta.dirname,'prototype.mjs'),file('server/prototype.mjs'))
      hook('server/session.mjs','function registerBoards(', "import { registerSpike } from './prototype.mjs'\nfunction registerBoards(")
      hook('server/session.mjs','  const activity = panels &&', '  if (panels) registerSpike(tool,documents,thread,panels,id);\n  const activity = panels &&')
    } else {
      const archive = execFileSync('git',['archive',baseline,...paths],{cwd:root})
      execFileSync('tar',['-xf','-'],{cwd:dir,input:archive})
    }
    symlinkSync(resolve(root,'node_modules'),file('node_modules'),'dir')
    // A fixed camera for comparison. Keep tldraw's actual shape renderers.
    hook('editor/main.jsx','setEditor(ed);','setEditor(ed); window.spikeEditor = ed;')
    hook('editor/main.jsx','<Tldraw key=', '<Tldraw hideUi key=')
    execFileSync(process.execPath,['scripts/build-editor.mjs'],{cwd:dir,stdio:'inherit'})
    const {lab} = await import(file('review/v010/lab.mjs'))
    return await lab(run,1000)
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
