import {isDeepStrictEqual} from 'node:util'
import {fingerprint,type Step} from './workflow'
import type {runPlan,runUsage,stageUsage} from './run-contract'

type Usage=ReturnType<typeof runUsage>
type Trial={task:string;repeat:number;passed:boolean;exhausted?:boolean;tokens?:number;steps?:Pick<Step,'kind'|'model'|'usage'>[]}
type Row=Trial & {arm:string}
type Report={
  format:string
  plan:{policy?:string;execution:ReturnType<typeof runPlan>;simulate?:boolean;contract?:unknown;config?:{image?:string;controls?:boolean}}
  usage:Usage
  stages?:ReturnType<typeof stageUsage>['stages']
  resolved?:Record<string,string>
  rows?:Row[]
  result?:{conditions?:{probes:string;grader:string;checks:string;repair:string;model:string;digest:string};rows?:Row[];conditionalTrials?:Trial[];count?:number;conditional?:{passed:number;tokens?:number}}
}

function trialTokens(row:Trial,adaptive:boolean){
  if(adaptive) return row.tokens!==undefined && Number.isSafeInteger(row.tokens) && row.tokens>0?row.tokens:null
  if(row.exhausted!==false || !Array.isArray(row.steps)) return null
  let total=0
  for(const step of row.steps){
    if(!step.usage){
      if(step.model || ['solve','inspect','hypothesize','specify'].includes(step.kind)) return null
      continue
    }
    const {inputTokens,outputTokens}=step.usage
    if(![inputTokens,outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)) return null
    total+=inputTokens+outputTokens
  }
  return total>0 && Number.isSafeInteger(total)?total:null
}

function outcome(report:Report){
  const {suite,counts,repeats}=report.plan.execution
  const count=counts.holdout*repeats
  if(!Number.isSafeInteger(count)||count<1) throw Error('독립 평가 건수를 확인하세요.')
  let rows:Trial[]|undefined
  if(suite==='adaptive'){
    const passed=report.result?.conditional?.passed
    if(report.result?.count!==count || passed===undefined || !Number.isSafeInteger(passed) || passed<0 || passed>count)
      throw Error('조건부 검토 결과가 불완전해요.')
    rows=report.result?.conditionalTrials
    if(rows===undefined) return {rate:100*passed/count}
  }else rows=(suite==='hard'?report.result?.rows:report.rows)?.filter(row=>row.arm==='E')
  if(!Array.isArray(rows) || rows.length!==count || rows.some(row=>typeof row?.task!=='string'||!row.task || typeof row.passed!=='boolean' ||
    !Number.isSafeInteger(row.repeat)||row.repeat<0||row.repeat>=repeats))
    throw Error('선발 공정 결과가 불완전해요.')
  const keys=rows.map(row=>JSON.stringify([row.task,row.repeat])).sort()
  if(new Set(keys).size!==count || new Set(rows.map(row=>row.task)).size!==counts.holdout)
    throw Error('독립 평가 과제 또는 반복이 중복됐어요.')
  const wins=new Map<string,number>()
  const tokens=new Map<string,number|null>()
  let passed=0
  for(const row of rows){
    const win=Number(row.passed&&!row.exhausted)
    wins.set(row.task,(wins.get(row.task)??0)+win)
    const used=trialTokens(row,suite==='adaptive')
    const previous=tokens.get(row.task)
    tokens.set(row.task,used===null||previous===null?null:(previous??0)+used)
    passed+=win
  }
  if(suite==='adaptive' && passed!==report.result?.conditional?.passed)
    throw Error('조건부 검토 합계와 과제별 결과가 달라요.')
  const expected=report.result?.conditional?.tokens
  if(suite==='adaptive' && expected!==undefined && ![...tokens.values()].includes(null) &&
    [...tokens.values()].reduce<number>((sum,n)=>sum+(n??0),0)!==expected)
    throw Error('조건부 검토 토큰 합계와 과제별 기록이 달라요.')
  return {keys,wins,tokens,rate:100*passed/count}
}

export function compareReports(base:Report,current:Report){
  const reports=[base,current]
  for(const report of reports){
    if(report.format==='breeder-screening-v1') throw Error('중간 탈락 기록에는 독립 평가가 없어요.')
    if(!report.plan?.execution || !report.usage || !report.plan.execution.dataset)
      throw Error('공통 실행 기록이 있는 2.38 이상 보고서를 선택하세요.')
    if(report.plan.execution.mode==='offline') throw Error('오프라인 연습은 실측 비교에서 제외해요.')
  }
  if(!!base.plan.policy!==!!current.plan.policy) throw Error('실행 결과와 사후 추정치는 비교할 수 없어요.')
  const a=base.plan.execution,b=current.plan.execution
  if(a.suite!==b.suite || a.dataset!==b.dataset || a.repeats!==b.repeats || !isDeepStrictEqual(a.counts,b.counts))
    throw Error('평가 종류, 과제 구성과 반복 수가 같아야 해요.')
  if(a.suite==='adaptive'){
    const left=base.result?.conditions,right=current.result?.conditions
    if(!!left!==!!right || !!a.evaluation!==!!b.evaluation) throw Error('평가 조건 지문이 없는 이전 기록과 비교할 수 없어요.')
    for(const report of reports){
      const expected=report.plan.execution.evaluation
      const actual=report.result?.conditions
      if(!actual && !expected) continue
      if(!actual || !expected) throw Error('평가 조건 지문이 누락됐어요.')
      const {digest,probes,...rules}=actual
      if(digest!==fingerprint({probes,...rules})||!isDeepStrictEqual(rules,expected))
        throw Error('저장된 평가 조건과 승인 계획이 다릅니다.')
    }
    if(left && right){
      if(left.probes!==right.probes || left.checks!==right.checks) throw Error('공개 검사 집합이 달라요.')
      if(left.repair!==right.repair) throw Error('수정 규칙이 달라요.')
      if(left.grader!==right.grader) throw Error('채점기 버전이 달라요.')
      if(left.model!==right.model) throw Error('평가 모델이 달라요.')
    }
  }
  if(a.mode!==b.mode || !isDeepStrictEqual(a.roles,b.roles) || !isDeepStrictEqual(base.resolved,current.resolved))
    throw Error('실행 모드 또는 역할별 모델이 달라요.')
  if(a.schema!==b.schema || !isDeepStrictEqual(a.manifests,b.manifests) || a.grader!==b.grader || !isDeepStrictEqual(base.plan.contract,current.plan.contract) ||
    base.plan.config?.image!==current.plan.config?.image || !!base.plan.config?.controls!==!!current.plan.config?.controls ||
    !isDeepStrictEqual(a.limits.caps,b.limits.caps)) throw Error('채점 환경, 실험군 또는 과제별 한도가 달라요.')
  const left=outcome(base),right=outcome(current)
  let tasks=null,efficiency=null
  if(left.wins && right.wins){
    if(!isDeepStrictEqual(left.keys,right.keys)) throw Error('독립 평가 과제가 달라요.')
    const changes=[]
    const details=[]
    let improved=0,regressed=0
    for(const [task,before] of left.wins){
      const after=right.wins.get(task)!
      const x=left.tokens.get(task),y=right.tokens.get(task)
      if(x!=null && y!=null) details.push({task,base:x,current:y,delta:y-x,baseWins:before,currentWins:after})
      if(before===after) continue
      if(after>before) improved++
      else regressed++
      changes.push({task,base:before,current:after,delta:after-before})
    }
    changes.sort((x,y)=>x.delta-y.delta || x.task.localeCompare(y.task))
    details.sort((x,y)=>Math.abs(y.delta)-Math.abs(x.delta)||x.task.localeCompare(y.task))
    efficiency={details,excluded:left.wins.size-details.length}
    tasks={repeats:a.repeats,improved,regressed,unchanged:left.wins.size-changes.length,changes}
  }
  const rows:{label:string;base:number;current:number;delta:number}[]=[]
  function add(label:string,x:number|null,y:number|null){
    if(x===null || y===null || !Number.isFinite(x)||!Number.isFinite(y)) throw Error('사용량 정보가 불완전해요.')
    rows.push({label,base:x,current:y,delta:y-x})
  }
  add(a.suite==='adaptive'?'조건부 검토 성공률 (%)':'선발 공정 E 성공률 (%)',left.rate,right.rate)
  if(efficiency && !efficiency.excluded){
    const before=efficiency.details.reduce((sum,row)=>sum+row.base,0)
    const after=efficiency.details.reduce((sum,row)=>sum+row.current,0)
    add(a.suite==='adaptive'?(base.plan.policy?'조건부 정책 실행 토큰':'조건부 정책 추정 토큰'):'선발 공정 E 토큰',before,after)
  }
  add('전체 요청 (회)',base.usage.calls,current.usage.calls)
  add('전체 토큰',base.usage.tokens,current.usage.tokens)
  if(a.mode==='api') add('전체 추정 비용 (USD)',base.usage.usd,current.usage.usd)
  const restored=!!(base.stages?.restored || current.stages?.restored)
  const stages={discovery:'탐색',screen:'중간 검증',holdout:'독립 평가'} as const
  if(!restored) for(const key of Object.keys(stages) as (keyof typeof stages)[]){
    const x=base.stages?.[key],y=current.stages?.[key]
    if(x&&y) add(stages[key]+' 토큰',x.tokens,y.tokens)
  }
  return {suite:a.suite,rows,restored,tasks,efficiency}
}
