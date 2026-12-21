// Counterbalanced read-to-submit pilot. Neither format needs hand-coded geometry.
// Start each trial once, then supply the patch on the CLI. Only simulated stores.
import {BoardStore} from '../../server/store.mjs';
import {session} from '../../server/session.mjs';
import {project,bytes} from './editing/prototypes.mjs';
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const [mode,number,payload]=process.argv.slice(2);
const trial=Number(number);
const [name,entry,check,reject,retry,success,edge,newLabel]=[
 ['Orders','Collect basket','In stock?','Backorder','Update basket','Ship','Change','View alternatives'],
 ['Identity','Read token','Signed?','Reject','Revalidate','Accept','Review','Contact support'],
 ['Billing','Load payment','Settled?','Refund','Resubmit','Archive','Resolve','Ask for approval'],
 ['Dispatch','Scan parcel','Valid address?','Hold','Rescan','Dispatch','Correct','Verify postcode']
][trial-1];
const format=[1,4].includes(trial)?'compact':'semantic';
const dir='.build/v013-pilot/'+trial, path=dir+'/trial.json';
const store=new BoardStore(dir),rpc=session(store,{active:()=>[]});
await rpc.handle(JSON.stringify({threadId:'trial'}));
let serial=0;
const boardId='default';
const read=()=>store.read('trial',boardId);
async function call(name,args) {
  const {result}=JSON.parse(await rpc.handle(JSON.stringify({jsonrpc:'2.0',id:++serial,method:'tools/call',params:{name,arguments:{boardId,...args}}})));
  if(result.isError) throw Error(result.content[0].text);
  return result.structuredContent;
}
try {
  if(mode==='start'){
    assert(!existsSync(path),'Use a fresh pilot directory');
    mkdirSync(dir,{recursive:true});
    const [a,b,c,d,e]=['op','cr','hl','tw','se'].map((x,i)=>x+(i*trial+trial));
    const {frameId}=await call('board_diagram',{frame:name,expectedRevision:0,diagram:{
      nodes:{[a]:entry,[b]:{shape:'diamond',text:check},[c]:reject,[d]:retry,[e]:success},
      edges:[[a,b],[b,e,'Yes'],[b,c,'No'],[c,d,edge],[d,a,'Retry']]}});
    const graph=project(read(),frameId);
    const view=format==='compact'?await call('board_read',{frameId}):graph;
    const prompt='Remove only the "'+edge+'" arrow. Rename its destination card to "'+newLabel+'". Submit a single JSON object {"removeEdges":["<arrow ID>"],"relabel":{"<nodeKey>":"<new label>"}}. Edge tuples, if present, are [from,to,label,arrow ID].';
    console.log(prompt,JSON.stringify(view));
    writeFileSync(path,JSON.stringify({format,trial,frameId,d,arrow:graph.edges.find(x=>x[2]===edge)[3],inputBytes:bytes(view),start:Date.now()}));
  } else {
    const received=Date.now();
    assert.equal(mode,'submit');
    const record=JSON.parse(readFileSync(path));
    const {frameId,d,arrow,inputBytes,start}=record;
    assert(!record.result);
    const patch=JSON.parse(payload);
    assert.deepEqual(patch,{removeEdges:[arrow],relabel:{[d]:newLabel}});
    await call('board_diagram',{frameId,patch,expectedRevision:1});
    const saved=project(read(),frameId);
    assert.equal(saved.nodes[d],newLabel);
    assert.equal(saved.edges.length,4);
    assert(!saved.edges.some(e=>e[3]===arrow));
    record.result={format,trial,inputBytes,readToSubmitMs:received-start,throughVerifiedSaveMs:Date.now()-start};
    writeFileSync(path,JSON.stringify(record));
    console.log(record.result);
  }
} finally {await rpc.close();store.close();}
