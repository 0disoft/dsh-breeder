import {applyPolicy,projectRelease} from './project-release'
import {checkEvidence,graphOf,qualifiesForRelease} from '../src/experiment'
import {recommend,type Observation} from '../src/workflow-routing'
import {savingsDecision} from '../src/savings'
import {armIds,baselines,candidate as candidateArm,rolloutArms} from '../src/competition-arms'
import {trackModel,ModelChange} from '../src/model-version'
import {workflowContract} from '../src/versions'
import { sandbox } from './project-sandbox'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync,readFileSync,writeFileSync,renameSync,unlinkSync } from 'node:fs'
import { fingerprint,compile,type Workflow } from '../src/workflow'
import { materialize } from '../src/workflow-search'
import { trial } from '../src/workflow-run'
import { client } from '../src/arena'
import { Spending } from '../src/spending'
import { grade,checkIsolation } from './harness-runner'
import { validationPlan } from '../src/project-validation'
import { storage } from '../src/project-state'
import { version } from '../package.json'
import { classify } from '../src/turns'
import { enabled, settings } from '../src/management'
import { sessionTask } from '../src/virtual'

type Row={task:string;repeat:number;arm:string;passed:boolean}
type Repetitions = [Map<string,Row>,Map<string,Row>]
function indexResults(rows:Row[]) {
  const tasks=new Map<string,Repetitions>()
  let valid=true
  for(const row of rows) {
    if(row.repeat!==0 && row.repeat!==1) return
    if(typeof row.passed!=='boolean') valid=false
    let pair=tasks.get(row.task)
    if(!pair) {
      pair=[new Map(),new Map()]
      tasks.set(row.task,pair)
    }
    const arms=pair[row.repeat]
    if(arms.has(row.arm) && rolloutArms.includes(row.arm)) return
    arms.set(row.arm,row)
  }
  return {tasks,valid}
}

export function qualifies(rows:Row[]) {
  return qualifiesIndexed(indexResults(rows))
}

function qualifiesIndexed(index:ReturnType<typeof indexResults>) {
  if(!index?.valid) return false
  return qualifiesForRelease([...index.tasks.keys()],baselines,candidateArm,2,
    (task,arm,i)=>index.tasks.get(task)?.[i].get(arm)?.passed)
}

export function loadReport(root:string,id:string,key:string,seedOnly=false,requireV3=false) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run')
  const report=JSON.parse(readFileSync(join(root,id+'.json'),'utf8'))
  if(report.plan?.extended || report.format==='breeder-diagnostic-v1') throw Error('진단 결과는 배포할 수 없어요.')
  const receipt=JSON.parse(readFileSync(join(root,id+'.jsonl'),'utf8').trim().split('\n').at(-1)!)
  if(report.api===3 || requireV3){
    const {plan,graphs,rows}=report
    if(report.api!==3 || report.kind!=='competition'||report.id!==id||plan.api!==3||
      report.format!=='breeder-review-v4'||plan.key!==key||!plan.config||report.summary.offline!==false||
      plan.execution?.deploymentCandidate!==true||plan.execution.suite!=='competition'||
      plan.execution.mode!==(plan.config.account?'account':'api')||!plan.custom||plan.config.final!==true||
      !receipt.completed||receipt.hash!==fingerprint(report)||report.signature!==fingerprint(plan)||
      fingerprint(plan.contract)!==fingerprint(workflowContract)) throw Error('Unverified workflow')
    const spec=plan.experiment
    const quality=checkEvidence(spec,rows)
    if(spec.repeats!==plan.execution.repeats || spec.tasks.length!==plan.execution.counts.holdout ||
      fingerprint(spec.tasks)!==fingerprint(plan.execution.manifests[2].map((t:{id:string})=>t.id)) ||
      spec.arms.some((arm:string)=>graphs[arm]?.schema!==2) ||
      rows.some((row:{arm:string;hash:string})=>row.hash!==compile(graphs[row.arm]))) throw Error('Changed experiment')
    const winner=materialize(report.search.winner.genome)
    if(compile(winner)!==report.search.winner.hash || compile(graphOf(winner))!==compile(graphs[spec.candidate]))
      throw Error('Changed workflow')
    const savings=plan.config.savings
    if(savings===undefined?!quality:
      spec.candidate!==candidateArm||fingerprint(spec.baselines)!==fingerprint(baselines)||
      spec.repeats!==2||!savingsDecision(rows,savings).eligible) throw Error('Unverified workflow')
    return report
  }
  const index=indexResults(report.rows)
  const ids=armIds(report.plan.config?.controls)
  if (report.rows.some((r:any)=>r.exhausted && rolloutArms.includes(r.arm))) throw Error('Incomplete budget comparison')
  if (!index || report.rows.length!==index.tasks.size*ids.length*2) throw Error('Incomplete experiment')
  for(const repetitions of index.tasks.values()) {
    for(const pair of repetitions) {
      for(const arm of ids) if(!pair.has(arm)) throw Error('Incomplete experiment')
    }
  }
  const config=report.plan.config
  const eligible=config?.savings===undefined?qualifiesIndexed(index):
    config.final===true && report.plan.custom===true && report.signature===fingerprint(report.plan) &&
    index.valid && index.tasks.size===report.plan.estimate?.holdout &&
    savingsDecision(report.rows,config.savings).eligible
  if (!receipt.completed || receipt.hash!==fingerprint(report) || (report.plan.version!==version && fingerprint(report.plan.contract??null)!==fingerprint(workflowContract) &&
      !(seedOnly && report.format==='breeder-review-v3' && /^2[.](?:1[0-9]|2[0-7])[.][0-9]+$/.test(report.plan.version))) ||
      report.plan.key!==key || report.summary.offline || !report.plan.config || !eligible) throw Error('Unverified workflow')
  return report
}

type RecheckState = {blockedRuns?:string[];recheck?:{id:string;reason:string;at:number}}
export function blockedRuns(...states:RecheckState[]) {
  const ids=new Set<string>()
  for(const state of states) {
    for(const id of state.blockedRuns??[]) ids.add(id)
    if(state.recheck) ids.add(state.recheck.id)
  }
  return [...ids]
}

function observationConsent(key:string) {
  try {
    const pref = settings(storage(false),key)
    return enabled(pref) ? pref.consentId ?? 'legacy' : undefined
  } catch {
    // Unreadable preferences never opt a task into reporting.
    return undefined
  }
}

export async function rollout(root:string,key:string,legacy:Workflow,action:string,arg:string,confirmation?:string,consent?:string,taskInput?:import('../src/virtual').Virtual,route?:{key:string;scope:string;inferred:string}) {
  const path=join(root,'deployment.json')
  writeFileSync(path+'.lock','',{flag:'wx'})
  try {
    const state=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{percent:0,history:[]}
    const save=(value:RecheckState & Record<string,unknown>)=>{
      const blocked=blockedRuns(state,value)
      if(blocked.length) value={...value,blockedRuns:blocked}
      writeFileSync(path+'.tmp',JSON.stringify(value),{mode:0o600})
      renameSync(path+'.tmp',path)
    }
    if (action==='rollback') {
      save({...state,percent:0})
      return 'Restored legacy workflow'
    }
    const restoring = action === 'previous'
    const previous = state.previous
    const current = { id: state.id, model: state.model, percent: state.percent, graphHash: state.graphHash }
    if (action === 'stop' || restoring) {
      if (!state.percent) throw Error('No active workflow')
      if (action === 'stop') {
        const plan = { key, current, next: { id: 'baseline', percent: 0 }, revision: fingerprint(state) }
        const signature = fingerprint(plan)
        if (!confirmation) return {plan,signature}
        if (signature !== confirmation) throw Error('Review deployment again')
        save({...state,percent:0})
        return 'Restored legacy workflow'
      }
      if (!previous?.id || ![5,20,50,100].includes(previous.percent) || blockedRuns(state,previous).includes(previous.id))
        throw Error('No eligible previous workflow')
    }
    const id=restoring?previous.id:action==='deploy'?arg:state.id
    let release
    try {
      release=projectRelease(root,key,id,legacy)
      if(action!=='deploy' && (restoring?previous:state).projectSource && !release) throw Error('Missing project release')
    } catch(error) {
      if(!restoring && action!=='deploy' && state.percent && state.projectSource)
        save({...state,percent:0,recheck:{id,reason:'재검증 조건 변경',at:Date.now()}})
      throw error
    }
    const report=release??loadReport(root,id,key,false,true)
    if(!release){
      const dataset=validationPlan(storage(false),key)
      if (!dataset || fingerprint([dataset.discovery,dataset.screen,dataset.holdout])!==report.plan.dataset) throw Error('Dataset changed')
      if (compile(legacy)!==compile(report.plan.legacy)) throw Error('Baseline changed')
    }
    const flow=release?release.policy:report.graphs[report.plan.experiment.candidate]
    const graphHash=release?fingerprint(flow):compile(flow)
    const config=report.plan.config
    const workerModel = config.worker.provider + '@' + config.worker.model
    if (restoring) {
      if (previous.graphHash !== graphHash || previous.evidence !== fingerprint(report) ||
          previous.projectSource !== release?.plan.source) throw Error('Changed workflow')
      const next = {id, model:workerModel, percent:previous.percent, graphHash}
      const plan = {key,current,next,revision:fingerprint(state)}
      const signature = fingerprint(plan)
      if (!confirmation) return {plan,signature}
      if (signature !== confirmation) throw Error('Review deployment again')
      save({...previous, deployment:randomUUID(), model:workerModel, previous:undefined})
      return {percent:previous.percent}
    }
    if (state.percent && action!=='deploy' && state.graphHash!==graphHash) throw Error('Changed workflow')
    if (action==='deploy') {
      if(blockedRuns(state).includes(id)) throw Error('중단된 공정은 새 실험으로 재검증하세요.')
      const percent=state.id===id?({0:5,5:20,20:50,50:100} as Record<number,number>)[state.percent]:5
      if (!percent || (percent>5 && state.history.filter((v:boolean)=>v).length<5)) throw Error('Need five successful candidate tasks or already at 100%')
      const plan={id,percent,flow,config,revision:fingerprint(state),evidence:fingerprint(report)}
      const signature=fingerprint(plan)
      if (!confirmation) return {plan,signature}
      if (signature!==confirmation) throw Error('Review deployment again')
      save({api:3,deployment:randomUUID(),id,percent,graphHash,model:workerModel,projectSource:release?.plan.source,history:[],samples:state.id===id?state.samples:[],advice:state.id===id?state.advice:[],evidence:plan.evidence,previous:state.percent?{...state,previous:undefined}:undefined})
      return {percent}
    }
    if (!state.percent || state.evidence!==fingerprint(report)) throw Error('No active workflow')
    if (!taskInput || taskInput.schema!==4) throw Error('Expected a schema 4 task')
    const task=sessionTask(taskInput)
    const compare=action==='compare'
    const candidate=compare||parseInt(fingerprint([id,task.id]).slice(0,8),16)%100<state.percent
    const selected=candidate?flow:legacy
    const model=config.worker
    const plan={key,id,deployment:state.deployment,route,candidate,account:config.account,compare,baseline:compare?compile(legacy):undefined,image:config.image,percent:state.percent,model,reviewer:config.reviewer,flow:candidate?graphHash:compile(legacy),projectSource:release?.plan.source,task:fingerprint(task),cost:config.cost,requests:config.requests}
    const signature=fingerprint(plan)
    if (!confirmation) return {plan,signature}
    if (signature!==confirmation || consent!=='--approve-sources') throw Error('Confirm task and sources')
    await checkIsolation()
    const consentId = candidate && !compare ? observationConsent(key) : undefined
    const spending=config.account?new Spending({requests:config.requests}):new Spending({cost:config.cost,requests:config.requests,inputPrice:model.inputPrice,outputPrice:model.outputPrice})
    try {
      const reviewSpend=config.reviewer && (config.account?new Spending({requests:config.requests}):new Spending({cost:config.cost,requests:config.requests,inputPrice:config.reviewer.inputPrice,outputPrice:config.reviewer.outputPrice}))
      const seen={...report.resolved}
      const worker=trackModel('worker',seen,client(model,spending))
      const reviewer=reviewSpend && trackModel('reviewer',seen,client(config.reviewer,reviewSpend))
      const result=release&&candidate?await applyPolicy(task,worker,flow):
        await trial(selected,task,worker,grade,undefined,true,reviewer)
      if (config.image && result.passed) result.passed=(await sandbox(config.image,result.artifact)).passed
      if (compare) {
        const baseline=await trial(legacy,task,worker,grade)
        if(config.image && baseline.passed) baseline.passed=(await sandbox(config.image,baseline.artifact)).passed
        if(release && baseline.passed && !result.passed) {
          save({...state,percent:0,recheck:{id,reason:'기존 공정 통과 · 정책 실패',at:Date.now()}})
          return {route,baseline,candidate:result,spending,recheck:true}
        }
        return {route,baseline,candidate:result,spending,reviewSpend}
      }
      if (candidate) {
        state.last={at:Date.now(),cost:spending.cost+(reviewSpend?.cost??0),passed:result.passed,task:fingerprint(task)}
        const observation = consentId && observationConsent(key) === consentId
          ? {taskType:route?.inferred ?? classify(taskInput.prompt),model:seen.worker && model.provider+'@'+seen.worker,graphHash}
          : {}
        const samples:Observation[]=[...(state.samples??[]),{...state.last,...observation,tokens:spending.tokens+(reviewSpend?.tokens??0)}].slice(-10)
        state.samples=samples
        state.advice=recommend(samples,!!config.account)
        state.history.push(result.passed)
        if(release && state.advice.length){
          save({...state,percent:0,recheck:{id,reason:state.advice.join(' · '),at:Date.now()}})
          return {route,id,projectSource:state.projectSource,candidate,percent:0,recheck:true,spending,...result}
        }
        if (samples.slice(-5).filter(sample=>!sample.passed).length>=2) state.percent=0
        if(!state.percent) {
          const fallback=!release && state.previous?.id!==id?state.previous:undefined
          save({...fallback??state,recheck:{id,reason:'최근 5회 중 2회 실패',at:Date.now()}})
          return {route,id,projectSource:state.projectSource,candidate,percent:fallback?.percent??0,recheck:true,spending,reviewSpend,...result}
        }
        save(state)
      }
      return {route,id,advice:state.advice,candidate,percent:state.percent,spending,reviewSpend,...result}
    } catch(error) {
      if(error instanceof ModelChange) save({...state,percent:0,recheck:{id,reason:'응답 모델 변경',at:Date.now()}})
      else if (release || (candidate && !compare)) save({...state,percent:0,recheck:{id,reason:'실행 오류',at:Date.now()}})
      throw error
    }
  } finally {unlinkSync(path+'.lock')}
}
