import {isDeepStrictEqual} from 'node:util'
import {taskFamily,type Family} from './hard-probes'
import type {Task,Files} from './workflow'
import type {Grade} from './workflow-run'

export type ProbePool=Partial<Record<Family,unknown[]>>
export const probePrompt='Design boundary inputs as JSON only. Return four lists with up to three inputs each: numeric (arrays of 1-10 integers -9..9), events (arrays of 1-10 integers -4..4), graph (arrays of 1-8 directed edges [u,v] with vertices 0..3), text (strings of 1-10 Unicode code points). Try ties, repetitions and unusual boundaries. Include no code or expected answers. Diversify beyond previous inputs.'

function valid(key:Family,x:unknown){
  if(key==='text') return typeof x==='string' && [...x].length>0 && [...x].length<=10
  if(!Array.isArray(x)||!x.length||x.length>10) return false
  if(key==='graph') return x.length<=8 && x.every(edge=>Array.isArray(edge)&&edge.length===2&&edge.every(n=>Number.isInteger(n)&&n>=0&&n<=3))
  return x.every(n=>Number.isInteger(n)&&Math.abs(n)<=(key==='events'?4:9))
}

export function extendPool(previous:ProbePool,proposal:unknown){
  const pool:ProbePool={}
  for(const key of ['numeric','events','text','graph'] as const){
    const inputs=[...(previous[key]??[])]
    const list=proposal && typeof proposal==='object'?Reflect.get(proposal,key):null
    if(Array.isArray(list)) for(const x of list.slice(0,3)){
      if(valid(key,x)&&!inputs.some(y=>isDeepStrictEqual(x,y))) inputs.push(x)
    }
    pool[key]=inputs.slice(-6)
  }
  return pool
}

export async function prepareProbes(task:Task,pool:ProbePool,grade:Grade){
  const family=taskFamily(task.id)
  const candidates=family?pool[family]??[]:[]
  const inputs=candidates.filter(x=>!isDeepStrictEqual(x,task.example[0]) &&
    !task.checks.some(c=>isDeepStrictEqual(x,c[0])) &&
    !['line-diff','window-count','ledger','weighted-bookings'].includes(task.id) &&
    (task.id!=='batching'||(Array.isArray(x)&&x.every(n=>n>0))))
  if(!inputs.length) return []
  const expected=await grade(task.answer,inputs)
  if(expected.length!==inputs.length) throw Error('Incomplete probe validation')
  return inputs.flatMap((input,i)=>{
    const result=expected[i]
    return result.kind==='value'?[{input,value:result.value}]:[]
  })
}

export async function probeResults(files:Files,checks:Awaited<ReturnType<typeof prepareProbes>>,grade:Grade){
  if(!checks.length) return []
  const results=await grade(files,checks.map(c=>c.input))
  if(results.length!==checks.length) throw Error('Incomplete evolved probes')
  return checks.map((c,i)=>({input:c.input,failed:!isDeepStrictEqual(results[i],{kind:'value',value:c.value})}))
}

export async function probeFailure(...args:Parameters<typeof probeResults>){
  return (await probeResults(...args)).some(p=>p.failed)
}
