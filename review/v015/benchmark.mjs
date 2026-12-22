import { resolve } from 'node:path'
import { stage,baseline } from './stage.mjs'
import { benchmark } from '../edit-benchmark.mjs'
await benchmark(run=>stage(true,run),baseline,(invoke,shapeId,find,replacement,expectedRevision)=>
  invoke('spike',{op:'replace',shapeId,find,replacement,expectedRevision}),resolve(process.argv[2]??'.build/v015'))
