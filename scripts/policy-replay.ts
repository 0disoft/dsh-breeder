import {fingerprint} from '../src/workflow'
import {taskFamily,type Family} from '../src/hard-probes'
import {review,policies,type Policy,type Signals,type Gate} from './hard-adaptive'

type Outcome={passed:boolean;tokens:number;cost:number}
type Observation={id:string;repeat:number;signals:Signals;flagged:boolean;selected:boolean;base?:Outcome;full?:Outcome}
type Live=Outcome & {task:string;repeat:number;signals:Signals;reasons:string[];selected:boolean;base?:Outcome;digest:string}
type Search={gate:Gate;balancedGate:Gate;economyGate:Gate;families:Partial<Record<Family,Gate>>;pack?:{digest:string;policy:unknown}}
type Report={
  id:string;signature:string;replayHash?:string
  plan:{version:string;suite:string;policy?:Policy;execution:{mode:string;repeats:number;manifests:{id:string}[][]}}
  search:Search
  result:{count:number;pairs?:Observation[];conditionalTrials:Live[];conditional:{passed:number;reviews:number;tokens:number}}
}

function validateOutcome(row:Outcome){
  if(typeof row.passed!=='boolean'||!Number.isSafeInteger(row.tokens)||row.tokens<0||
    !Number.isFinite(row.cost)||row.cost<0) throw Error('Invalid replay outcome')
}

export function replay(report:Report,legacyPairs?:Observation[]){
  const {plan,signature,search,result,id,replayHash}=report
  const {mode,repeats,manifests}=plan.execution
  const legacy=/^3[.][01][.]/.test(plan.version)
  if(plan.suite!=='adaptive'||signature!==fingerprint(plan)||
    (!legacy && replayHash!==fingerprint([id,signature,search,result]))) throw Error('Changed replay evidence')
  const tasks=manifests[2].map(t=>t.id)
  const count=tasks.length*repeats
  if(!Number.isSafeInteger(repeats)||repeats<1||!count||new Set(tasks).size!==tasks.length||
    result.count!==count) throw Error('Incomplete holdout')
  let rows:Observation[]
  if(plan.policy){
    const pack=search.pack
    if(!pack||pack.digest!==fingerprint(pack.policy)||!policies.includes(plan.policy)) throw Error('Changed review policy')
    rows=result.conditionalTrials.map(row=>{
      if(row.digest!==pack.digest) throw Error('Changed review policy')
      validateOutcome(row)
      return {id:row.task,repeat:row.repeat,signals:row.signals,flagged:row.reasons.length>0,
        selected:row.selected,base:row.selected?row.base:row,full:row.selected?row:undefined}
    })
  }else rows=(legacy?legacyPairs:result.pairs)??[]
  const seen=new Set<string>()
  if(rows.length!==count) throw Error('Incomplete holdout')
  for(const row of rows){
    const key=JSON.stringify([row.id,row.repeat])
    if(!tasks.includes(row.id)||!Number.isInteger(row.repeat)||row.repeat<0||row.repeat>=repeats||seen.has(key))
      throw Error('Invalid holdout identity')
    seen.add(key)
    const s=row.signals
    if(typeof row.flagged!=='boolean'||typeof row.selected!=='boolean'||typeof s.failed!=='boolean'||
      ![s.length,s.branches].every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Invalid routing signals')
    if(row.base) validateOutcome(row.base)
    if(row.full) validateOutcome(row.full)
    if((!plan.policy && !row.full)||(!row.base && (!legacy||!row.selected||!plan.policy))) throw Error('Incomplete holdout')
  }
  const baseline=plan.policy??'quality'
  function evaluate(policy:Policy|'always'|'never'){
    let passed=0,reviews=0,tokens=0,cost=0,improved=0,regressed=0
    const missing:{task:string;repeat:number;review:boolean}[]=[]
    for(const row of rows){
      const family=taskFamily(row.id)
      const gate=policy==='quality'?search.gate:policy==='economy'?search.economyGate:
        policy==='family'&&family?search.families[family]??search.balancedGate:search.balancedGate
      const selected=policy==='always'||(policy!=='never'&&(policy==='evidence'?row.flagged:review(row.signals,gate,row.flagged)))
      if(policy===baseline && selected!==row.selected) throw Error('Inconsistent routing decision')
      reviews+=Number(selected)
      const outcome=selected?row.full:row.base
      if(!outcome){
        missing.push({task:row.id,repeat:row.repeat,review:selected})
        continue
      }
      const prior=row.selected?row.full:row.base
      if(!prior) throw Error('Missing original outcome')
      if(prior.passed&&!outcome.passed) regressed++
      if(!prior.passed&&outcome.passed) improved++
      passed+=Number(outcome.passed)
      tokens+=outcome.tokens
      cost+=outcome.cost
    }
    const totals=missing.length?null:{passed,reviews,improved,regressed,
      tokens:mode==='offline'?null:tokens,usd:mode==='api'?cost:null}
    return {policy,covered:count-missing.length,missing,totals}
  }
  const scores=[...policies.map(evaluate),evaluate('always'),evaluate('never')]
  const original=scores.find(s=>s.policy===baseline)?.totals
  if(!original||original.passed!==result.conditional.passed||original.reviews!==result.conditional.reviews||
    (original.tokens!==null&&original.tokens!==result.conditional.tokens)) throw Error('Inconsistent original totals')
  return {api:3,id,mode,legacy,baseline,count,scores,requests:0,deployable:false}
}
