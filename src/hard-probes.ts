import {matches,type Check} from './graders'
import type {Files,Task} from './workflow'
import type {Grade} from './workflow-run'

type PublicTask=Pick<Task,'id'|'prompt'|'files'|'example'>
type Contract={helper:Check,inputs:unknown[],exact?:Check[]}

const families={
  numeric: ['prefix-peaks', 'odd-counts', 'weighted-bookings', 'batching', 'ring-gain', 'smooth-cut', 'increasing-paths', 'balanced-split', 'pair-distance', 'paint-blocks', 'min-product', 'cooldown', 'mod-window', 'rank-stream'],
  text: ['line-diff', 'unicode-runs', 'unique-points', 'pal-cut', 'nonoverlap', 'one-swap', 'rotation', 'erase-runs', 'distinct-cover', 'prefix-borders', 'edit-pal', 'alternating', 'unique-token'],
  graph: ['reach-zero', 'mutual-links', 'shortest-simple', 'cycle-members', 'topo-count', 'feedback', 'dominators'],
  events: ['active-ids', 'window-count', 'ledger', 'lfu', 'undo-redo', 'queue-aging', 'nested', 'lease']
}
export type Family=keyof typeof families
export function taskFamily(id:string){
  return (Object.keys(families) as Family[]).find(key=>families[key].includes(id))
}

// Only properties stated by the public Hard v1 contract. No reference execution.
function contract({id}:PublicTask):Contract {
  switch(id){
    case 'prefix-peaks': return {helper:[-7,7],inputs:[[],[-1,0]]}
    case 'unicode-runs': return {helper:['😀 x',3],inputs:['','😀😀']}
    case 'reach-zero': return {helper:[[2,4],[4,2]],inputs:[[],[[0,0]]]}
    case 'active-ids': return {helper:[-3,3],inputs:[[],[1,1,0,-1]]}
    case 'odd-counts': return {helper:[-5,-10],inputs:[[],[2,2]]}
    case 'unique-points': return {helper:['😀z','😀'],inputs:['','aaa']}
    case 'mutual-links': return {helper:[[3,4],7],inputs:[[],[[2,2]]]}
    case 'weighted-bookings': return {helper:[[17,-5],[-5,17]],inputs:[[],[[1,3,2],[3,5,1]]]}
    case 'window-count': return {helper:[' B ','b'],inputs:[[],[[2,'x'],[2,'x'],[7,'X']]]}
    case 'line-diff': return {helper:['😀x',['😀','x']],inputs:[['',''],['😀','x']]}
    case 'ledger': return {helper:[-9,9],inputs:[[],[['x',4],['y','x'],['z','x']]]}
    case 'batching': return {helper:[11,true],inputs:[[]],exact:[[[10,11,1],[[10],[11],[1]]]]}
  }
  const family=taskFamily(id)
  if(family==='numeric'){
    const empty:Record<string,unknown>={'ring-gain':null,'min-product':null,'balanced-split':null,
      'increasing-paths':[0,1],'paint-blocks':[0,1],cooldown:[0,0]}
    return {helper:[-8,1],inputs:[[-7],[0,6,6,-2]],exact:[[[],Object.hasOwn(empty,id)?empty[id]:[]]]}
  }
  if(family==='text'){
    return {helper:['😀 x',3],inputs:['',' ','😀😀Z']}
  }
  if(family==='graph'){
    return {helper:[[3,1],[1,3]],inputs:[[],[[2,2]],[[0,3],[0,3]]]}
  }
  if(family==='events'){
    return {helper:[-9,9],inputs:[[],[5,5,0,-5,0,0,0]]}
  }
  throw Error('Missing public contract for '+id)
}

export async function inspectDraft(task:PublicTask,files:Files,grade:Grade){
  const {helper,inputs,exact=[]}=contract(task)
  const checks:Check[]=[task.example,[null,null],[{probe:helper[0]},helper[1]],...exact]
  const results=await grade(files,[...checks.map(c=>c[0]),...inputs])
  if(results.length!==checks.length+inputs.length) throw Error('Incomplete public probe results')
  const reasons=new Set<string>()
  const failed=new Set<string>()
  for(const [i,check] of checks.entries()){
    if(!matches(check,results[i],[])) failed.add('check:'+i)
  }
  for(const name of Object.keys(task.files)){
    if(!files[name]?.trim() || files[name]===task.files[name]) failed.add('file:'+name)
  }
  const publicFailed=!matches(task.example,results[0],[])
  const nullFailed=!matches(checks[1],results[1],[])
  if(publicFailed) reasons.add('example')
  if(nullFailed) reasons.add('preservation')
  if(!matches(checks[2],results[2],[])) reasons.add('helper')
  if(Object.keys(task.files).some(name=>!files[name]?.trim() || files[name]===task.files[name])) reasons.add('file')
  const nullable=['nonoverlap','shortest-simple','balanced-split']
  for(const [i,result] of results.entries()){
    if(result.kind!=='value'){
      failed.add('execution:'+i)
      reasons.add(result.kind)
      continue
    }
    if(i>=3 && i<checks.length && !matches(checks[i],result,[])) reasons.add('boundary')
    if(i===0 || i>=checks.length){
      if(i>0 && result.value===null && nullable.includes(task.id)) continue
      if(task.id==='one-swap' ? !Number.isSafeInteger(result.value) : !Array.isArray(result.value)){
        reasons.add('format')
        failed.add('format:'+i)
      }
    }
  }
  return {reasons:[...reasons],publicFailed,nullFailed,failed}
}
