import {readFileSync,writeFileSync} from 'node:fs'
const read=path=>readFileSync(new URL(path,import.meta.url))
const images={}
for(let i=3;i<=9;i++)for(const side of ['before','after']){
  const key=i+'-'+side
  images[key]='data:image/png;base64,'+read('evidence/'+key+'.png').toString('base64')
}
for(const [key,file] of [['5-failure','seq-long'],['6-failure','flow-skip']]){
  images[key]='data:image/png;base64,'+read('evidence/edges/'+file+'.png').toString('base64')
}
const source=read('playback.html').toString().replace('/*DATA*/null',read('evidence/results.json').toString())
 .replace('/*PHOTOS*/{}',JSON.stringify(images))
writeFileSync(new URL('evidence/whiteboard-trials.html',import.meta.url),source)
