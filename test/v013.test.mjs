import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { activityHub } from '../server/activity.mjs';
import { session } from '../server/session.mjs';
import { auth } from '../review/v010/cases.mjs';

const boardId = 'default';
const { frame, ...diagram } = auth;
async function flow(t) {
  const f = await fixture(t);
  const { frameId } = await f.change('board_diagram', { frame, diagram });
  const graph = (options = {}) => f.call('board_read', { boardId, frameId, view: 'graph', ...options });
  return { ...f, frameId, graph };
}

test('graph read uses patchable keys and arrow IDs, even with parallel edges and duplicate keys', async t => {
  const { read, change, edit, graph, frameId, call } = await flow(t);
  const original = read();
  const first = await graph();
  assert.deepEqual(first.nodes, auth.nodes);
  assert.equal(first.edges.length, 4);
  const compact = await call('board_read', { boardId, frameId });
  assert(JSON.stringify(first).length < JSON.stringify(compact).length / 3);
  assert.deepEqual(read(), original);
  await change('board_diagram', { frameId, patch: { addEdges: [['validate','failure','Timeout']] } });
  const next = await graph();
  const timeout = next.edges.find(e => e[2] === 'Timeout');
  assert.deepEqual(timeout.slice(0,2), ['validate','failure']);
  await change('board_diagram', { frameId, patch: { removeEdges: [timeout[3]] } });
  assert.deepEqual((await graph()).edges, first.edges);
  const cards = compact.shapes.filter(s => s.nodeKey);
  const [a,b,c] = cards;
  edit(s => {
    s[a.id].meta.whiteboardNode = s[b.id].meta.whiteboardNode = 'duplicate';
    delete s[c.id].meta.whiteboardNode;
    s[b.id].isLocked = true;
  });
  const copied = await graph();
  for (const s of [a,b,c]) assert(Object.hasOwn(copied.nodes, s.id));
  assert.deepEqual(copied.locked, [b.id]);
  await change('board_diagram', { frameId, patch: { relabel: { [a.id]: 'Renamed' } } });
  assert.deepEqual(await graph({ revision: original.revision }), first);
  for (const options of [{ search:'No' }, { limit:1 }, { scope:'selection' }, { frameId:undefined }])
    await assert.rejects(graph(options), /frameId/);
  edit(s => { delete s[compact.bindings[0].id]; });
  await assert.rejects(graph(), /bound cards/);
});

test('search previews page matches by file, text, key and name without leaking full source', async t => {
  const { change, frameId, call, graph } = await flow(t);
  const code = 'İ'.repeat(40)+'needle'+' '.repeat(4096)+'SpecialSymbol\n'+'x'.repeat(4100);
  const {shapeIds} = await change('board_draw',{frameId,items:[0,1].map(i=>({
    type:'code', language:'typescript', code, filename:'handler'+i+'.ts', x:20, y:20+i*100,
  }))});
  const search = (search,extra={})=>call('board_read',{boardId,view:'preview',search,...extra});
  const file = await search('HANDLER',{frameId,type:'code',limit:1});
  assert.equal(file.total,2);
  assert.equal(file.nextOffset,1);
  assert.equal(file.hits[0].field,'filename');
  assert.equal((await search('handler',{offset:1})).hits[0].id,shapeIds[1]);
  const body = await search('specialsymbol',{shapeIds:[shapeIds[1]]});
  assert.equal(body.hits.length,1);
  assert.match(body.hits[0].preview,/SpecialSymbol/);
  assert(body.hits[0].preview.length<=72);
  assert(JSON.stringify(body).length<350);
  assert.equal((await search('failure')).hits[0].field,'nodeKey');
  assert.equal((await search('Authentication')).hits[0].field,'name');
  assert.match((await search('needle')).hits[0].preview,/needle/);
  const mixed = await graph();
  assert.equal(mixed.annotations.length,2);
  assert.equal(mixed.patchable,false);
  await assert.rejects(change('board_diagram',{frameId,patch:{relabel:{login:'Sign in'}}}),/only unrotated cards/);
  assert.deepEqual(await graph(),mixed);
  assert.equal((await call('board_read',{boardId,shapeIds:[shapeIds[0]]})).shapes[0].code,code);
  await assert.rejects(search(undefined),/search term/);
});

function sink(clients, thread = 'test', activity = true) {
  const events = [];
  const ws = {readyState:1, bufferedAmount:0, send:data=>events.push(JSON.parse(data).activity)};
  const client = {ticket:{thread},boardId,activity};
  clients.set(ws,client);
  return { events, ws, client };
}

test('presence leases are scoped, replayable, short-lived and independent of intermediate write results',async t=>{
  const clients = new Map();
  const active = sink(clients), legacy = sink(clients,'test',false), other = sink(clients,'other');
  const { panels, call, change, read, store } = await fixture(t);
  const {shapeIds} = await change('board_draw',{items:[{type:'box',x:0,y:0,w:240,h:80,text:'Review'}]});
  const hub = activityHub(clients);
  // A second MCP connection uses the same store. Browser RPC can't start activity.
  const agent = session(store,{...panels,activity:hub});
  await agent.handle(JSON.stringify({threadId:'test'}));
  t.after(()=>agent.close());
  let id=0;
  async function run(name,args) {
    const {result} = JSON.parse(await agent.handle(JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',
      params:{name,arguments:{boardId,...args}}})));
    if(result.isError) throw Error(result.content[0].text);
    return result.structuredContent;
  }
  const before=read();
  const mark=args=>run('board_activity',args);
  const task={state:'working',shapeIds,label:'Checking auth'};
  await assert.rejects(mark({...task,shapeIds:['shape:missing']}),/Unknown/);
  await assert.rejects(mark({...task,zone:{pageId:'page:page',x:0,y:0,w:5,h:5}}),/either/);
  await assert.rejects(mark({...task,label:'Reverse\u202e'}));
  await assert.rejects(run('board_read',{shapeIds:[...shapeIds,'shape:missing'],activity:'Unknown'}),/Unknown/);
  assert.equal(active.events.length,0);
  assert.deepEqual(await run('board_read',{shapeIds,revision:2,activity:task.label}),await call('board_read',{boardId,shapeIds}));
  assert.deepEqual(read(),before);
  assert.equal(active.events[0].state,'working');
  assert(active.events[0].ttl<=30000);
  const edit=(expectedRevision,text)=>run('board_edit',{expectedRevision,changes:[{shapeId:shapeIds[0],text}]});
  assert((await edit(2,'Review')).unchanged);
  await edit(2,'First');
  await assert.rejects(run('board_read',{shapeIds,revision:2,activity:'Old'}),/current/);
  await assert.rejects(edit(2,'Conflict'),/conflict/);
  await edit(3,'Second');
  assert.equal(active.events.length,1);
  const join=sink(clients);
  hub.replay(join.ws,join.client);
  assert.equal(join.events[0].label,task.label);
  assert.equal((await mark({state:'finish'})).sent,2);
  assert.equal(active.events.at(-1).state,'done');
  assert.equal(active.events.at(-1).label,'Finished');
  hub.replay(join.ws,join.client);
  assert.equal(join.events.length,2);
  await edit(4,'Third');
  assert.equal(active.events.at(-1).label,'Updated');
  await mark(task);
  await agent.close();
  assert.equal(active.events.at(-1).state,'clear');
  assert(!legacy.events.length && !other.events.length);
  assert.equal(read().revision,5);
});

test('activity expires without further writes or replays',async t=>{
  const clients=new Map(), {ws,client,events}=sink(clients);
  const hub=activityHub(clients);
  t.mock.timers.enable({apis:['Date','setTimeout']});
  const { registerActivity }=await import('../server/activity.mjs');
  const {z}=await import('zod');
  let mark;
  const store={read:()=>({revision:1,snapshot:{store:{'page:p':{typeName:'page'}}}})};
  const agent=registerActivity((_name,_description,_schema,fn)=>{mark=fn},store,'test',hub,z.string());
  mark({boardId,state:'working',label:'Testing',zone:{pageId:'page:p',x:0,y:0,w:20,h:20}});
  t.mock.timers.tick(29000);
  hub.replay(ws,client);
  assert.equal(events.at(-1).ttl,1000);
  t.mock.timers.tick(1001);
  hub.replay(ws,client);
  agent.close();
  assert.equal(events.length,2);
});
