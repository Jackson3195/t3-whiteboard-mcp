// Test builds have a private editor.html and disposable stores. Never install
// a new MCP tool or overwrite the user's live editor during a spike.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here,'../..');
export function stage(candidate) {
  mkdirSync(resolve(root,'.build'),{recursive:true});
  const dir = mkdtempSync(resolve(root,'.build/presence-'));
  const file = path => resolve(dir,path);
  const edit = (path, before, after) => {
    const old = readFileSync(file(path),'utf8');
    if (old.split(before).length !== 2) throw Error('Rebase spike hook in '+path+' at '+before);
    writeFileSync(file(path),old.replace(before,()=>after));
  };
  const dispose = () => rmSync(dir,{recursive:true,force:true});
  try {
    // Keep this historical before/after experiment tied to the v0.12 source.
    const baseline = execFileSync('git', ['archive', '6e31e39e4359ca68a29a7fada26d0a4c4adf4536',
      'server', 'shared', 'editor', 'scripts', 'package.json'], {cwd:root});
    execFileSync('tar', ['-xf', '-'], {cwd:dir,input:baseline});
    symlinkSync(resolve(root,'node_modules'),file('node_modules'),'dir');
    edit('editor/main.jsx','setEditor(ed);','setEditor(ed); window.spikeEditor = ed;');
    if (candidate) {
      cpSync(resolve(here,'activity.mjs'),file('server/activity.mjs'));
      cpSync(resolve(here,'Presence.jsx'),file('editor/Presence.jsx'));
      edit('server/panel.mjs','selectionCount: z.int()', 'activityV1: z.boolean().optional(), selectionCount: z.int()');
      edit('server/panel.mjs','color: z.string().max(128)', 'nodeKey: z.string().max(80).optional(), color: z.string().max(128)');
      edit('server/panel.mjs','import { randomBytes }',"import { activityHub } from './activity.mjs';\nimport { randomBytes }");
      edit('server/panel.mjs','const clients = new Map();','const clients = new Map(), presence = activityHub();');
      edit('server/panel.mjs','client.context = context.parse(msg.context);',`const joined = !client.context?.activityV1 || client.boardId !== msg.context.boardId;
            client.context = context.parse(msg.context);
            if (joined && client.context.activityV1) presence.replay(ws,entry.thread,client.context.boardId);`);
      edit('server/panel.mjs','    open(thread, boardId) {',`    publish: (...args) => presence.publish(clients,...args),
    open(thread, boardId) {`);
      edit('server/session.mjs',"scope: z.literal('selection')", "activity: id.max(56).optional(), scope: z.literal('selection')");
      edit('server/session.mjs','function registerBoards(server, store, thread, panels) {',`import { activitySession } from './activity.mjs';
function registerBoards(server, store, thread, panels) {
  const activity = panels && activitySession(tool,store,thread,panels);`);
      edit('server/session.mjs','return response(await operation(args));',`return response(await (activity ? activity.run(name,args,operation) : operation(args)));`);
      edit('server/session.mjs','  }, (args) => store.readAsset(thread, args));','  }, (args) => store.readAsset(thread, args));\n  return activity;');
      edit('server/session.mjs','  let peer;', '  let peer, activity;');
      edit('server/session.mjs','        registerBoards(server, store, threadId, panels);','        activity = registerBoards(server, store, threadId, panels);');
      edit('server/session.mjs','close: () => peer?.close(),','close: () => { activity?.close(); return peer?.close(); },');
      edit('editor/panel.js','lastContext = structuredContent;', 'lastContext = {...structuredContent, activityV1:true};');
      edit('editor/panel.js','} else if (msg.command) {','} else if (msg.activity) { app.onActivity?.(msg); } else if (msg.command) {');
      edit('editor/panel.js','socket.onclose = ({ code }) => {','socket.onclose = ({ code }) => { app.onActivity?.(null);');
      edit('editor/main.jsx',"import { addCode }", "import { Presence } from './Presence.jsx';\nimport { addCode }");
      edit('editor/main.jsx','        onMount={mount} />}','        onMount={mount} />}\n      {inPanel && editor && board && <Presence key={board.key} {...{app,editor,board,dirty,busy}}/>}');
    }
    execFileSync(process.execPath,['scripts/build-editor.mjs'],{cwd:dir,stdio:'inherit'});
    return {dir,dispose};
  } catch (e) {dispose(); throw e;}
}
