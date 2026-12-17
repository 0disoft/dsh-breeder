import {baselines,candidate,rolloutArms} from './competition-arms'
import type {Step} from './workflow'

export type Savings={margin:number;required:string[]}
type Row={task:string;arm:string;repeat:number;passed:boolean;exhausted:boolean;steps:Step[]}

export function validateSavings(policy:Savings,ids:string[]){
  if(!policy || !Number.isFinite(policy.margin) || policy.margin<=0 || policy.margin>10 ||
    !Array.isArray(policy.required) || !policy.required.length ||
    policy.required.some(id=>!ids.includes(id))) throw Error('허용 차이(0 초과~10%p)와 필수 독립 과제 ID를 확인하세요.')
}

// Two one-sided bounds per baseline. Allocate 0.0125 to each of four bounds.
// In the absence of losses, P(no loss in n tasks) <= (1 - mean loss)^n.
export function savingsDecision(rows:Row[],policy:Savings){
  const tasks=new Map<string,Map<string,Row>>()
  const totals=new Map<string,number>()
  const reasons=new Set<string>()
  for(const row of rows){
    if(![...rolloutArms].includes(row.arm)) continue
    const pair=tasks.get(row.task)??new Map<string,Row>()
    tasks.set(row.task,pair)
    const key=row.arm+row.repeat
    if(pair.has(key)||![0,1].includes(row.repeat)||typeof row.passed!=='boolean')
      throw Error('Incomplete budget comparison')
    if(row.exhausted!==false) reasons.add('과제 예산 초과 또는 사용량 미확인')
    pair.set(key,row)
    let tokens=0
    for(const step of row.steps){
      if(!step.usage){
        if(step.model || ['solve','inspect','hypothesize','specify'].includes(step.kind)) reasons.add('토큰 기록 누락')
        continue
      }
      const {inputTokens,outputTokens}=step.usage
      if(![inputTokens,outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Invalid usage')
      tokens+=inputTokens+outputTokens
    }
    if(!tokens) reasons.add('토큰 기록 누락')
    totals.set(row.arm,(totals.get(row.arm)??0)+tokens)
  }
  const n=tasks.size
  validateSavings(policy,[...tasks.keys()])
  if(n<8) reasons.add('독립 과제 8개 미만')
  const comparisons=baselines.map(arm=>{
    const deltas:number[]=[]
    for(const [id,pair] of tasks){
      let delta=0
      for(const i of [0,1]){
        const a=pair.get(arm+i),b=pair.get(candidate+i)
        if(!a||!b) throw Error('Incomplete experiment')
        if(policy.required.includes(id)&&!b.passed) reasons.add('필수 과제 실패 · '+id)
        delta+=(Number(b.passed)-Number(a.passed))/2
      }
      deltas.push(delta)
    }
    const mean=deltas.reduce((a,b)=>a+b,0)/n
    const lower=Math.max(-1,mean-Math.sqrt(2*Math.log(80)/n),
      deltas.every(d=>d>=0)?Math.pow(1/80,1/n)-1:-1)
    const base=totals.get(arm)??0
    const used=totals.get(candidate)??0
    if(!base || used*100>base*85) reasons.add(arm+' 대비 토큰 절감률 15% 미만')
    if(lower < -policy.margin/100) reasons.add(arm+' 대비 품질 하한 미충족 · 차이 또는 표본 수 확인')
    return {arm,mean,lower,saved:base?1-used/base:null}
  })
  return {eligible:!reasons.size,reasons:[...reasons],comparisons,tasks:n}
}
