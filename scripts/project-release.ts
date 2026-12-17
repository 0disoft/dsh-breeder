import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {readFileSync,writeFileSync,openSync,closeSync,existsSync,readdirSync,unlinkSync} from 'node:fs'
import {compile,fingerprint,type Workflow,type Step,type Task} from '../src/workflow'
import {joinTask,type Bundle} from '../src/experiment'
import {sessionTask,type Virtual} from '../src/virtual'
import {runPlan,runUsage} from '../src/run-contract'
import {client} from '../src/arena'
import {Spending} from '../src/spending'
import {trackModel} from '../src/model-version'
import {trial,type Solve} from '../src/workflow-run'
import {signEvidence} from '../src/objective'
import {diagnosticModel} from './hard-service'
import {executeDraft,metrics,freezePolicy,rankGates} from './hard-adaptive'
import {grade,checkIsolation} from './harness-runner'
import type {Progress} from './race-job'
import {publishReport,reserveHoldouts} from './experiment-storage'
import {version} from '../package.json'

function read(root:string,id:string){
  if(!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid project run')
  return JSON.parse(readFileSync(join(root,id+'.json'),'utf8'))
}

function source(root:string,key:string,id:string){
  const report=read(root,id)
  const {plan,signature,discovery,screen,holdout}=report
  if(report.format!=='breeder-project-v1'||report.api!==3||report.kind!=='diagnostic'||
    plan.key!==key||plan.offline!==false||plan.suite!=='project'||signature!==fingerprint(plan))
    throw Error('온라인 프로젝트 맞춤 검토 기록을 선택하세요.')
  const {digest,...pack}=report.package
  const selection=rankGates(discovery,screen)
  const frozen=freezePolicy(plan.policy,{...selection,families:{}},{},plan.execution.roles.worker)
  if(pack.id!==id||report.id!==id||pack.key!==key||pack.schema!==1||pack.grader!=='quickjs@3'||
    pack.mode!==plan.execution.mode||pack.dataset!==plan.execution.dataset||digest!==fingerprint(pack)||
    pack.evidence!==fingerprint([signature,discovery,screen,holdout])||fingerprint(pack.policy)!==frozen.digest)
    throw Error('프로젝트 패키지 변경')
  const calls:Step[]=[...discovery,...screen,...holdout].flatMap(row=>row.steps).filter(step=>step.usage)
  const resolved=calls[0]?.model
  if(!resolved||calls.length!==report.usage.calls||calls.some(step=>step.model!==resolved)||
    metrics(true,calls).tokens!==report.usage.tokens) throw Error('모델 또는 사용량 불일치')
  return {digest,policy:frozen.policy,mode:pack.mode,resolved,checks:pack.checks}
}

type Score=ReturnType<typeof metrics>
type Pair={task:string;baseline:Score;candidate:Score}
export function releaseSummary(rows:Pair[]){
  const wins=rows.filter(r=>r.candidate.passed&&!r.baseline.passed).length
  const losses=rows.filter(r=>!r.candidate.passed&&r.baseline.passed).length
  const total=(arm:'baseline'|'candidate')=>{
    const passed=rows.filter(r=>r[arm].passed).length
    const tokens=rows.reduce((n,r)=>n+r[arm].tokens,0)
    const usd=rows.reduce((n,r)=>n+r[arm].cost,0)
    return {passed,tokens,usd,perPass:passed?tokens/passed:null,costPerPass:passed?usd/passed:null}
  }
  return {count:rows.length,wins,losses,baseline:total('baseline'),candidate:total('candidate'),
    eligible:rows.length>=8&&!losses&&signEvidence(wins,losses,1)==='verified'}
}

export async function applyPolicy(task:Task,worker:Solve,policy:ReturnType<typeof freezePolicy>['policy']){
  const {result,decision}=await executeDraft(task,worker,grade,[],policy,false,policy,true)
  return {...result,decision}
}

type Config=NonNullable<Parameters<typeof diagnosticModel>[0]>
export async function revalidate(root:string,key:string,legacy:Workflow,id:string,cases:(Virtual|Bundle)[],
  config:Config,approval?:string,sources=false,progress?:Progress){
  const pack=source(root,key,id)
  const {model,account}=diagnosticModel(config)
  if(!config||config.checkpoint||pack.mode!==(account?'account':'api')||pack.policy.model!==model.model)
    throw Error('원본과 동일한 모델과 환경이 필요해요.')
  if(!Array.isArray(cases)||cases.length<8||cases.length>256) throw Error('새 holdout 과제 8~256개가 필요해요.')
  const used=new Set<string>()
  for(const check of pack.checks) {
    used.add(check.id)
    used.add(check.privateHash)
    if(check.promptHash) used.add(check.promptHash)
    if(check.filesHash) used.add(check.filesHash)
  }
  const identities:string[]=[]
  const holdout=cases.map(input=>{
    const row=joinTask(input)
    const task=sessionTask(row)
    const keys=[task.id,fingerprint(task.checks),fingerprint(task.prompt.trim()),fingerprint(task.files)]
    if(row.split!=='holdout'||keys.some(k=>used.has(k))) throw Error('중복 없는 새 holdout 과제만 사용하세요.')
    identities.push(...keys)
    keys.forEach(k=>used.add(k))
    return task
  })
  const count=holdout.length
  const execution=runPlan('project',{discovery:[],screen:[],holdout},config,{worker:model.model},true)
  execution.budget.range={minimum:2*count,maximum:4*count}
  if(config.requests<2*count) throw Error('최소 요청 수 미달')
  const plan={api:3,version,key,suite:'project-release',custom:true,source:id,digest:pack.digest,
    resolved:pack.resolved,legacy,identities,execution,config:{worker:model,account,cost:config.cost,requests:config.requests}}
  const signature=fingerprint(plan)
  if(approval && (approval!==signature||!sources)) throw Error('재검증 과제와 전송을 다시 승인하세요.')
  const run=randomUUID()
  const locks=approval?identities.map(identity=>'holdout-'+fingerprint(identity)+'.lock'):[]
  const failures:unknown[]=[]
  if(approval) reserveHoldouts(root,locks,run,true,false)
  try {
    const requested=new Set(identities)
    const files=new Set(readdirSync(root))
    for(const file of files){
      if(!file.endsWith('.release') || !files.has(file.slice(0,-8)+'.json')) continue
      const prior=read(root,file.slice(0,-8))
      if(prior.plan.identities.some((k:string)=>requested.has(k))) throw Error('중복 없는 새 holdout 과제만 사용하세요.')
    }
    if(!approval) return {plan,signature}
    await checkIsolation()
    const spending=new Spending({requests:config.requests,...(account?{}:
      {cost:config.cost,inputPrice:model.inputPrice,outputPrice:model.outputPrice})})
    const worker=trackModel('worker',{worker:pack.resolved},client(model,spending))
    const rows:Pair[]=[]
    for(const task of holdout){
      progress?.('holdout',task.id,account?spending.tokens:spending.cost)
      const baseline=await trial(legacy,task,worker,grade)
      const candidate=await applyPolicy(task,worker,pack.policy)
      rows.push({task:task.id,baseline:metrics(baseline.passed,baseline.steps),candidate:metrics(candidate.passed,candidate.steps)})
    }
    const summary=releaseSummary(rows)
    if(spending.ledger.worker?.unknown||summary.baseline.tokens+summary.candidate.tokens!==spending.tokens)
      throw Error('미정산 사용량')
    progress?.('holdout','완료',account?spending.tokens:spending.cost)
    const report={id:run,api:3,format:'breeder-project-release-v1',plan,signature,rows,summary,usage:runUsage(execution,[spending])}
    const path=join(root,run+'.json')
    const receipt=join(root,run+'.release')
    let created=false
    try {
      publishReport(path,report,()=>{
        const fd=openSync(receipt,'wx',0o600)
        created=true
        try { writeFileSync(fd,fingerprint(report)) }
        finally { closeSync(fd) }
      })
    } catch(error) {
      if(created){
        try { unlinkSync(receipt) }
        catch(cleanup){
          throw new AggregateError([error,cleanup],'재검증 기록 저장 및 정리 실패 · '+String(error)+' · '+String(cleanup))
        }
      }
      throw error
    }
    return {id:run,scores:true}
  } catch(error) {
    failures.push(error)
    throw error
  } finally {
    const originalCount=failures.length
    for(const lock of locks){
      try { unlinkSync(join(root,lock)) }
      catch(error){
        if(error instanceof Error && 'code' in error && error.code==='ENOENT') continue
        failures.push(error)
      }
    }
    if(failures.length>originalCount)
      throw new AggregateError(failures,'재검증 잠금 해제 실패 · '+failures.map(String).join(' · '))
  }
}

export function projectRelease(root:string,key:string,id:string,legacy:Workflow){
  if(!/^[a-f0-9-]{36}$/.test(id)||!existsSync(join(root,id+'.release'))) return
  const report=read(root,id)
  const {plan,rows}=report
  if(report.format!=='breeder-project-release-v1'||report.id!==id||plan.key!==key||plan.version!==version||
    fingerprint(report)!==readFileSync(join(root,id+'.release'),'utf8')||report.signature!==fingerprint(plan)||
    !releaseSummary(rows).eligible||compile(plan.legacy)!==compile(legacy)) throw Error('재검증 미통과 또는 기준 공정 변경')
  const pack=source(root,key,plan.source)
  if(pack.digest!==plan.digest||pack.resolved!==plan.resolved) throw Error('재검증 조건 변경')
  return {...report,policy:pack.policy,resolved:{worker:pack.resolved}}
}
