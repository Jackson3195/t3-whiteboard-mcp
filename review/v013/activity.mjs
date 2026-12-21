import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const id = z.string().trim().min(1).max(256);
const label = id.max(56);
const actions = new Set(['board_draw','board_diagram','board_edit','board_move','board_layout','frame_update']);
const targets = o => o.shapeIds ?? o.changes?.map(c=>c.shapeId) ?? (o.frameId && [o.frameId]);
const limit = ids => ids?.length <= 64 ? ids : undefined;
const coord = z.number().min(-1e7).max(1e7);
const length = z.number().positive().max(1e5);

// The server retains only declared, unexpired work. Never replay a completion.
// Deliver a relative TTL so client and service clocks need not match.
export function activityHub() {
  const active=new Map();
  function transmit(ws,boardId,event) {
    const ttl=event.expires-Date.now();
    if(ttl<=0 || ws.readyState!==1 || ws.bufferedAmount>65536)return 0;
    ws.send(JSON.stringify({boardId,activity:{...event,ttl}}));
    return 1;
  }
  return {
    replay(ws,thread,boardId) {
      for(const item of active.values()) {
        if(item.thread===thread && item.boardId===boardId) transmit(ws,boardId,item.event);
      }
    },
    publish(clients,thread,boardId,event) {
      const key=JSON.stringify([thread,boardId,event.actor]);
      clearTimeout(active.get(key)?.timer);
      active.delete(key);
      if(event.state==='working') {
        const timer=setTimeout(()=>active.delete(key),event.expires-Date.now());
        timer.unref();
        active.set(key,{thread,boardId,event,timer});
      }
      let sent=0;
      for(const [ws,c] of clients) if(c.ticket.thread===thread && c.boardId===boardId && c.context?.activityV1)
        sent+=transmit(ws,boardId,event);
      return sent;
    }
  };
}

// A tool connection owns one short-lived public task per board. A task can span
// several writes and retries. A successful standalone write just gets a flash.
export function activitySession(tool,store,thread,panels) {
  const actor = randomUUID(), tasks=new Map();
  function send(board,event) {
    try { return panels.publish(thread,board,{actor,...event}); }
    catch { return 0; } // A committed edit must never depend on a browser.
  }
  function end(board,finish=false) {
    const task=tasks.get(board);
    if(!task)return 0;
    clearTimeout(task.timer);
    tasks.delete(board);
    const state=finish?'done':'clear';
    return send(board,{...task.event,state,label:'Finished',expires:Date.now()+2200});
  }
  function start(board,event) {
    clearTimeout(tasks.get(board)?.timer);
    const timer=setTimeout(()=>tasks.delete(board),30000);
    timer.unref();
    tasks.set(board,{event,timer});
    return send(board,{...event,state:'working',expires:Date.now()+30000});
  }
  tool('board_activity','Share a public task on saved shapes or a page rectangle. Refresh within 30 seconds. Finish on success or clear on cancellation.',{
    boardId:id, state:z.enum(['working','finish','clear']), agent:id.max(20).optional(),
    label:label.optional(), shapeIds:z.array(id).min(1).max(64).optional(),
    zone:z.strictObject({pageId:id,x:coord,y:coord,w:length,h:length}).optional()
  },args=>{
    const {boardId,shapeIds,zone,label,agent='Agent'}=args;
    if(args.state!=='working')return {sent:end(boardId,args.state==='finish')};
    if(!label || !!zone===!!shapeIds) throw Error('Use a public label and one target.');
    const {snapshot,revision}=store.read(thread,boardId);
    const records=snapshot.store ?? {};
    if(zone ? records[zone.pageId]?.typeName!=='page' : shapeIds.some(k=>records[k]?.typeName!=='shape'))
      throw Error('Unknown activity target');
    return {sent:start(boardId,{shapeIds,zone,label,agent,revision})};
  },false);
  return {
    close(){for(const board of tasks.keys()) end(board);},
    async run(name,args,operation) {
      const board=args.boardId ?? 'default';
      if(name==='board_read' && args.activity) {
        if(args.revision || (!args.frameId && !limit(args.shapeIds)))
          throw Error('Declare activity on a current frame or up to 64 shapes.');
        const value=await operation(args);
        const ids=args.frameId?[args.frameId]:value.shapes.map(s=>s.id);
        if(ids.length)start(board,{shapeIds:ids,label:args.activity,agent:'Agent',revision:value.revision});
        return value;
      }
      const result=await operation(args);
      if(actions.has(name) && !args.dryRun && !result.unchanged && !tasks.has(board)){
        const ids=limit(targets(result)) ?? (result.frameId && [result.frameId]) ?? limit(targets(args));
        if(ids)send(board,{agent:'Agent',label:'Updated',shapeIds:ids,state:'done',
          revision:result.revision,expires:Date.now()+2200});
      }
      return result;
    }
  };
}
