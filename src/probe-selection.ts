import {taskFamily,type Family} from './hard-probes'
import type {ProbePool} from './evolved-probes'

type Observation={
  id:string;repeat:number;reasons:string[]
  probes:{input:unknown;failed:boolean}[]
  base:{passed:boolean;tokens:number};full:{passed:boolean;tokens:number}
}
const families:Family[]=['numeric','events','text','graph']
const key=(value:unknown)=>JSON.stringify(value)

function coverage(pool:ProbePool,rows:Observation[]){
  let hits=0,falseAlarms=0,extraTokens=0,unique=0
  for(const row of rows){
    const family=taskFamily(row.id)
    if(!family) continue
    const inputs=new Set(pool[family]?.map(key))
    if(!row.probes.some(p=>p.failed&&inputs.has(key(p.input)))) continue
    if(row.base.passed) falseAlarms++
    else hits++
    if(row.reasons.every(r=>r==='evolved')){
      if(!row.base.passed) unique++
      extraTokens+=row.full.tokens-row.base.tokens
    }
  }
  return {hits,falseAlarms,extraTokens,unique}
}

// Select on the first two attempts, then compare on the third, using identical drafts.
export function combinePools(incumbent:ProbePool,recent:ProbePool){
  const combined:ProbePool={}
  for(const family of families){
    const inputs=[...(incumbent[family]??[]),...(recent[family]??[])]
    combined[family]=[...new Map(inputs.map(input=>[key(input),input])).values()]
  }
  return combined
}

export function selectProbes(pool:ProbePool,rows:Observation[],baseline?:ProbePool){
  const train=rows.filter(r=>r.repeat%3!==2)
  const validation=rows.filter(r=>r.repeat%3===2)
  const selected:ProbePool={},recent:ProbePool={}
  const decisions=[]
  for(const family of families){
    const inputs=pool[family]??[]
    recent[family]=baseline?.[family]??inputs.slice(-6)
    const covered=new Set<number>()
    const candidates=inputs.map(input=>{
      const hits:number[]=[]
      let tested=0,falseAlarms=0,recovered=0,unique=0,extraTokens=0
      train.forEach((row,i)=>{
        if(taskFamily(row.id)!==family) return
        const check=row.probes.find(p=>key(p.input)===key(input))
        if(!check) return
        tested++
        if(!check.failed) return
        const alone=row.reasons.every(r=>r==='evolved')&&row.probes.filter(p=>p.failed).length===1
        if(alone) extraTokens+=row.full.tokens-row.base.tokens
        if(row.base.passed){falseAlarms++;return}
        hits.push(i)
        if(alone) unique++
        if(row.full.passed) recovered++
      })
      return {input,hits,tested,falseAlarms,recovered,unique,extraTokens}
    })
    const keep:unknown[]=[]
    const gain=(c:typeof candidates[number])=>c.hits.filter(i=>!covered.has(i)).length
    while(candidates.length){
      candidates.sort((a,b)=>gain(b)-gain(a)||a.falseAlarms-b.falseAlarms||
        b.unique-a.unique||b.recovered-a.recovered||a.extraTokens-b.extraTokens||b.tested-a.tested)
      const {hits,...item}=candidates.shift()!
      const added=hits.filter(i=>!covered.has(i)).length
      const reason=keep.length>=6?'limit':added?'coverage':item.falseAlarms?'falseAlarm':
        hits.length?'overlap':'explore'
      const retained=reason==='coverage'||reason==='explore'
      if(retained){
        keep.push(item.input)
        hits.forEach(i=>covered.add(i))
      }
      decisions.push({family,...item,hits:hits.length,added,retained,reason})
    }
    selected[family]=keep
  }
  return {pool:selected,decisions,validation:coverage(selected,validation),recent:coverage(recent,validation)}
}

export function plateau(history:ReturnType<typeof coverage>[]){
  let unique=-1,best=-Infinity,stale=0
  for(const row of history){
    const net=row.hits-row.falseAlarms
    stale=row.unique>unique||net>best?0:stale+1
    unique=Math.max(unique,row.unique)
    best=Math.max(best,net)
  }
  return history.length>=3 && stale>=2
}
