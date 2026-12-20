import { readFileSync } from 'node:fs'
const recipes=readFileSync(new URL('../../skills/whiteboard-drawing/references/layouts.md',import.meta.url),'utf8')
export const manualTodo=JSON.parse(recipes.split('```json')[1].split('```')[0])
export const todo={frame:'TODO',participants:['App','API','Store'],workstreams:['App','API'],phases:[
  {name:'Load',messages:[['App','API','GET /tasks'],['API','App','Task list',true]],notes:['Show an empty list','Return an empty array']},
  {name:'Complete',messages:[['App','API','PATCH /tasks/42'],['API','Store','Set done'],['Store','API','Saved',true],['API','App','Updated task',true]],notes:['Roll back on error','Persist the done flag']}
]}
export const auth={frame:'Authentication',nodes:{login:'Enter credentials',validate:{text:'Valid?',shape:'diamond'},
  success:'Open dashboard',failure:'Show error'}, edges:[['login','validate'],['validate','success','Yes'],
  ['validate','failure','No'],['failure','login','Retry']]}
