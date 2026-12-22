import assert from 'node:assert/strict'
import {stage} from './stage.mjs'
import {writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
const out=resolve(process.argv[2]??'.build/v016')
mkdirSync(out,{recursive:true})
const report={}
for(const after of [false,true]) await stage(after,async open=>{
  const side=after?'after':'before'
  const result=report[side]={}
  for(const [name,offset,widths] of [
    ['sameEdge',[0,0],[600,200]],
    ['header',[0,0,0,500,500],[1000,380,380,380,380]],
    ['aligned',[0,0,500,500],[380,380,380,380]],
    ['boundary',[0,24],[380,380]],
    ['excessive',[0,25],[380,380]],
    ['drift',[0,20,40],[380,380,380]],
    ['bridge',[0,0,500],[890,380,380]],
    ['thinOverlap',[0,365],[380,380]]
  ]){
    const {call,read}=await open(name)
    const frameIds=[]
    for(const [i,x] of offset.entries()){
      const y=name==='header'?[-3000,0,180,0,180][i]:name==='aligned'?(i%2)*200:name==='bridge'&&i===2?200:i*200
      frameIds.push((await call('frame_create',{expectedRevision:read().revision,x,y,name:name+i,w:widths[i],h:160})).frameId)
    }
    const initial=read()
    const apply=()=>call('board_repair',{frameIds,mode:'apply',expectedRevision:read().revision})
    if(['sameEdge','header','aligned'].includes(name)||(after&&name==='boundary')){
      const r=await apply()
      assert.deepEqual(r.moves.map(m=>m.y),['aligned','header'].includes(name)?[320,320]:[320])
      assert.equal(r.revision,initial.revision+1)
      assert((await apply()).unchanged)
      result[name]='repaired once'
    }else{
      await assert.rejects(apply(),/ambiguous/i)
      assert.deepEqual(read(),initial)
      result[name]='refused'
    }
  }
  if(after){
    const {call,read,paint}=await open('narrow')
    const {shapeIds:[shapeId]}=await call('board_draw',{expectedRevision:1,
      frame:{name:'Narrow',x:0,y:0,w:870,h:380},fit:false,
      items:[{type:'box',text:'A',x:40,y:40,w:60,h:60}]})
    await paint()
    const snapshot=read()
    await assert.rejects(call('preview16',{shapeId,expectedRevision:snapshot.revision,
      move:{x:315,y:40,text:'WWWWWWWWWWWW WWWWWWWWWWW'},add:{x:315,y:220,text:'New'}}),/clip/)
    assert.deepEqual(read(),snapshot)
    result.narrowPreview='refused'
  }
  const {call,read}=await open('highlights')
  const cases=[
    ['swap','a\nb\nc',[1],'a\nb','b\na',null],
    ['duplicates','x\ny\ny\nz',[2,3],'x','w\nx',[3,4]],
    ['deletionAbove','x\nu\nz',[3],'x\n','',[2]],
    ['blankLine','x\n\nz',[2],'x','x\nmore',[3]],
    ['newlineBelow','x\ny\nz',[1],'z','z\nextra',[1]],
    ['removedMark','x\ny\nz',[2],'y\n','',null],
    ['changedMark','x\ny\nz',[2],'y','a\nb',null],
    ['ambiguousFind','x\ny\ny',[1],'y','a\nb',null],
    ['unicode','📝\n\treturn 値',[2],'📝','注\n📝',[3]]
  ]
  for(const [i,[key,code,highlightLines,find,replacement,expected]] of cases.entries()){
    const {shapeIds:[shapeId]}=await call('board_draw',{expectedRevision:read().revision,items:[
      {type:'code',code,x:0,y:i*350,highlightLines}]})
    const before=read()
    const edit=()=>call('board_edit',{expectedRevision:before.revision,changes:[{shapeId,replace:{find,replacement}}]})
    if(!after&&key==='swap'){
      await edit()
      result[key]=read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines
      assert.deepEqual(result[key],[1])
    }else if(after&&expected){
      await edit()
      result[key]=read().snapshot.store[shapeId].meta.whiteboardCode.highlightLines
      assert.deepEqual(result[key],expected)
    }else{
      await assert.rejects(edit(),/highlight|exactly one/i)
      assert.deepEqual(before,read())
      result[key]='refused'
    }
  }
})
writeFileSync(resolve(out,'limits.json'),JSON.stringify(report,null,2)+'\n')
