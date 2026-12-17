import {fingerprint,type Task} from './workflow'
import type {Spending} from './spending'
import type {Caps} from './trial-budget'

export type Suite='competition'|'expanded'|'hard'|'adaptive'|'project'
export const repeats={competition:2,expanded:2,hard:2,adaptive:4,project:1} as const
export const adaptiveRounds={discovery:6,screen:2,holdout:repeats.adaptive} as const
export const hardCaps=(account:boolean)=>account?{calls:4}:{calls:4,usd:0.035}
type Config={final?:boolean;account?:boolean;requests:number;cost?:number;caps?:Caps}
export function evaluationRules(model:string|undefined){
  return {grader:'quickjs@3',checks:'hard-public@1',repair:'evolved-repair@1',model}
}
export function runPlan(suite:Suite,sets:{discovery:Task[];screen:Task[];holdout:Task[]},
  config:Config|undefined,roles:Record<string,string|undefined>,custom=false,policy?:string,generations=2){
  const {discovery,screen,holdout}=sets
  const diagnostic=suite==='project'||suite==='hard'||suite==='adaptive'
  const mode=!config?'offline':config.account?'account':'api'
  const pools=!config?0:diagnostic?1:Object.values(roles).filter(Boolean).length
  const requests=(config?.requests??0)*pools
  const usd=mode==='api' && config?.cost!==undefined?config.cost*pools:null
  if(!Number.isSafeInteger(requests) || (usd!==null && !Number.isFinite(usd))) throw Error('전체 실행 상한을 확인하세요.')
  // Each pair shares the draft, always reviews it, and may repair it once.
  if(!Number.isInteger(generations)||generations<2||generations>6) throw Error('공개 검사 생성은 2~6세대만 지원합니다.')
  const pairs=discovery.length*adaptiveRounds.discovery/2*generations+screen.length*adaptiveRounds.screen+holdout.length*adaptiveRounds.holdout
  const training=discovery.length+screen.length
  const range=suite==='project'&&config?{minimum:2*training+holdout.length,maximum:3*(training+holdout.length)}:suite==='adaptive' && config?{minimum:2*pairs+generations-(policy?holdout.length*adaptiveRounds.holdout:0),maximum:3*pairs+generations}:undefined
  const budget={pools,requests,usd,range}
  return {
    ...(suite==='adaptive'?{evaluation:evaluationRules(roles.worker)}:{}),
    budget,schema:2,manifests:[discovery,screen,holdout].map(tasks=>tasks.map(t=>({
      id:t.id,task:fingerprint([t.id,t.prompt,t.files,t.example]),probes:fingerprint(t.publicProbes??[]),
      evaluation:fingerprint([t.checks,t.answer]),grader:'quickjs@3'
    }))),suite,mode,roles,grader:'quickjs',repeats:repeats[suite],
    dataset:fingerprint([discovery,screen,holdout]),
    counts:{discovery:discovery.length,screen:screen.length,holdout:holdout.length},
    limits:{scope:diagnostic?'shared':'per-role',requests:config?.requests??0,usd:config?.cost,caps:suite==='hard'?hardCaps(!!config?.account):config?.caps},
    deploymentCandidate:suite==='competition' && config?.final===true && custom && holdout.length>=8
  }
}

export function runUsage(plan:ReturnType<typeof runPlan>,accounts:(Spending|undefined)[],shared={tokens:0,usd:0,calls:0}){
  let calls=0,tokens=0,cost=0
  for(const account of accounts){
    if(!account) continue
    calls+=account.requests
    tokens+=account.tokens
    cost+=account.cost
  }
  return {calls,tokens,usd:plan.mode==='api'?cost:null,
    independent:{calls:calls+shared.calls,tokens:tokens+shared.tokens,usd:plan.mode==='api'?cost+shared.usd:null}}
}

export type Stage='restored'|'discovery'|'screen'|'holdout'
export function stageUsage(plan:ReturnType<typeof runPlan>,accounts:(Spending|undefined)[]){
  const stages:Partial<Record<Stage,{calls:number;tokens:number;usd:number|null}>>={}
  let calls=0,tokens=0,usd=0
  function finish(stage:Stage){
    const current=runUsage(plan,accounts)
    stages[stage]={calls:current.calls-calls,tokens:current.tokens-tokens,usd:current.usd===null?null:current.usd-usd}
    calls=current.calls
    tokens=current.tokens
    usd=current.usd??0
  }
  if(accounts.some(a=>a?.requests)) finish('restored')
  return {stages,finish}
}
