import {stage} from './stage.mjs';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
export async function lab(candidate, run) {
  const {dir,dispose}=stage(candidate);
  const [{session},{BoardStore},{startPanels}]=await Promise.all(['session','store','panel'].map(m=>import(dir+'/server/'+m+'.mjs')));
  const store=new BoardStore(dir), panels=await startPanels(store);
  const clients=new Set(), errors=[];
  const brave='/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || (existsSync(brave)?brave:undefined)});
  let count=0;
  async function client(threadId='lab') {
    const rpc=session(store,panels);
    await rpc.handle(JSON.stringify({threadId}));
    clients.add(rpc);
    const call=async(name,args={})=>{
      const {result,error}=JSON.parse(await rpc.handle(JSON.stringify({jsonrpc:'2.0',id:++count,method:'tools/call',params:{name,arguments:args}})));
      if(error || result.isError) throw Error(error?.message ?? result.content[0].text);
      return result.structuredContent;
    };
    call.close=()=>{clients.delete(rpc);return rpc.close()};
    return call;
  }
  async function open(call,boardId='default',width=940,colorScheme='dark') {
    const {target}=await call('board_open',{boardId});
    const page=await browser.newPage({viewport:{width,height:780},colorScheme});
    page.setDefaultTimeout(4000);
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.message.slice(0,180))});
    await page.goto('http://127.0.0.1:'+target.port+target.path);
    await page.waitForFunction(()=>window.spikeEditor && document.querySelector('.tl-canvas'));
    await page.waitForFunction(()=>document.fonts.status==='loaded');
    for(let i=0;i<40;i++){
      if((await call('board_list')).panels?.some(p=>p.boardId===boardId&&p.path===target.path.split('#')[0]))return page;
      await page.waitForTimeout(25);
    }
    throw Error('Panel did not announce the board.');
  }
  try {await run({store,panels,client,open,browser});assert.deepEqual(errors,[]);}
  finally {
    await browser.close();
    for(const rpc of clients)await rpc.close();
    await panels.close();
    store.close();
    dispose();
  }
}
