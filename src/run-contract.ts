import {fingerprint,type Task} from './workflow'
import type {Spending} from './spending'
import type {Caps} from './trial-budget'

export type Suite='competition'|'expanded'|'hard'|'adaptive'
export const repeats={competition:2,expanded:2,hard:2,adaptive:4} as const
export const hardCaps=(account:boolean)=>account?{calls:4}:{calls:4,usd:0.035}
type Config={final?:boolean;account?:boolean;requests:number;cost?:number;caps?:Caps}
export function runPlan(suite:Suite,sets:{discovery:Task[];screen:Task[];holdout:Task[]},
  config:Config|undefined,roles:Record<string,string|undefined>,custom=false){
  const {discovery,screen,holdout}=sets
  const diagnostic=suite==='hard'||suite==='adaptive'
  const mode=!config?'offline':config.account?'account':'api'
  return {
    schema:1,suite,mode,roles,grader:'quickjs',repeats:repeats[suite],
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
