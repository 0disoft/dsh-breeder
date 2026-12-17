import {runPlan,runUsage,stageUsage} from '../src/run-contract'
import {validateSavings,savingsDecision,type Savings} from '../src/savings'
import {expanded} from '../src/expanded-suite'
import {graphOf} from '../src/experiment'
import {armIds,baselines,armRate,candidate as candidateArm,type ArmId} from '../src/competition-arms'
import {trackModel} from '../src/model-version'
import {workflowContract} from '../src/versions'
import { sandbox } from './project-sandbox'
import { recovery } from './recovery'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { openSync,closeSync,renameSync,readFileSync,unlinkSync,existsSync,mkdirSync,writeFileSync,appendFileSync } from 'node:fs'
import { loadReport } from './rollout'
import { version } from '../package.json'
import { validationPlan } from '../src/project-validation'
import { storage } from '../src/project-state'
import { projects,codeTasks } from '../src/code-tasks'
import { arena,client,gap,type Model } from '../src/arena'
import { Spending } from '../src/spending'
import { cachedGrade,branches,trial,type Solve } from '../src/workflow-run'
import { fingerprint,single,type Workflow,type Task } from '../src/workflow'
import { validateSelection,type Selection,dominated, materialize, searchFlows } from '../src/workflow-search'
import { grade,checkIsolation } from './harness-runner'

import {TrialBudget,type Caps} from '../src/trial-budget'
type Config = {savings?:Savings;shareDraft?:boolean;account?:boolean;caps?:Caps;controls?:boolean;image?:string;parallel?:number;optimizer?:Model;reviewer?:Model;checkpoint?:boolean;seed?:{key:string;id:string}; final?:boolean; worker:Model; frontier:Model; requests:number; cost?:number; candidates:number}
export async function compete(root:string,key:string,legacy:Workflow,config?:Config,approval?:string,sources=false,simulate=false,resume?:string,progress?:import('./race-job').Progress,selection:Selection={mode:"quality"},extended=false) {
  validateSelection(selection)
  const account=config?.account===true
  if(config) {
    for(const role of [config.worker,config.frontier,config.reviewer,config.optimizer]){
      if(role && (role.provider==='deepseek-account')!==account) throw Error('공급자와 실행 모드가 일치하지 않아요.')
    }
    if(account && (config.caps?.usd!==undefined || config.cost!==undefined)) throw Error('계정 모드는 요청·토큰 상한을 사용하세요.')
  }
  const data=extended?expanded:validationPlan(storage(!config),key)
  if (data && !data.discovery.length && config?.final) throw Error('Register discovery and screen tasks too')
  const discovery=data?.discovery.length ? data.discovery : codeTasks.slice(0,2)
  const screen=data?.screen.length ? data.screen : projects.slice(0,1)
  const holdout=data?.holdout ?? projects.slice(1)
  if(config?.savings!==undefined){
    if(config.final!==true || extended || !data) throw Error('비용 절감형은 미사용 프로젝트 독립 과제가 필요합니다.')
    validateSavings(config.savings,holdout.map(t=>t.id))
  }
  const candidates=config?.candidates ?? 3
  if (!Number.isInteger(candidates)||candidates<2||candidates>64) throw Error('Use 2..64 candidates')
  const source=config?.seed
  if (source && !/^[a-f0-9]{64}$/.test(source.key)) throw Error('Invalid seed project')
  const prior=source && loadReport(join(root,'..',source.key),source.id,source.key,true,true)
  const seed=prior?.search.winner.genome
  if (prior && (!Array.isArray(seed?.prompts) || !seed.prompts.length || seed.prompts.length>4 ||
    !seed.prompts.every((p:unknown)=>typeof p==='string' && p.length<=1024) || typeof seed.review!=='boolean')) throw Error('Unsupported seed')
  const identities=(tasks:Task[])=>tasks.map(t=>fingerprint([t.prompt,t.files,t.example]))
  const lineage=[...new Set<string>([...(prior?.lineage??[]),...identities(discovery),...identities(screen)])]
  const holdoutIds=identities(holdout)
  if (new Set(holdoutIds).size!==holdoutIds.length) throw Error('Duplicate holdout task')
  if (holdoutIds.some(id=>lineage.includes(id))) throw Error('Overlapping evaluation tasks')
  if (config?.final && (extended || !data || holdout.length<8)) throw Error('Use at least eight new custom tasks')
  if(config?.caps) {
    new TrialBudget(config.caps)
  }
  // H solves twice, I and J at least once each, in both repetitions.
  const extra=config?.controls?2*(2+1+1):0
  const minimum={worker:discovery.length+screen.length+(10+extra)*holdout.length,frontier:4*holdout.length}
  const maximum={worker:(candidates+5)*12*discovery.length+12*screen.length+(80+(config?.controls?24:0))*holdout.length,frontier:26*holdout.length}
  const estimate={minimum,maximum,outputLimit:2048,holdout:holdout.length,
    warning:holdout.length<8?'독립 과제 8개 미만 · 배포 불가':null}
  if (config && (!Number.isSafeInteger(config.requests) || config.requests<minimum.worker)) throw Error('최소 요청 수 미달 · 역할별 '+minimum.worker+'회 이상 필요')
  const execution=runPlan(extended?'expanded':'competition',{discovery,screen,holdout},config,{
    worker:config?.worker.model??'fixture',frontier:config?.frontier.model??'fixture',
    reviewer:config?.reviewer?.model,optimizer:config?.optimizer?.model},!!data&&!extended)
  const experiment={arms:[...armIds(config?.controls)],candidate:candidateArm,baselines:[...baselines],
    repeats:execution.repeats,tasks:holdout.map(t=>t.id)}
  const plan={execution,experiment,api:3,selection,contract:workflowContract,simulate,estimate,version,key,legacy,config,seed,adaptive:true,candidates,repeats:execution.repeats,dataset:execution.dataset,extended,custom:!!data&&!extended}
  const signature=fingerprint(plan)
  if (config && !approval) return {plan,signature}
  if (config && (signature!==approval || (data && !extended && !sources))) throw Error('Recheck plan and --approve-sources')
  await checkIsolation()
  if (resume && (!config?.checkpoint || !/^[a-f0-9-]{36}$/.test(resume))) throw Error('Invalid resume')
  const id=resume||randomUUID()
  const path=join(root,id+'.resume')
  if (resume && (existsSync(join(root,id+'.stopped.json'))||!existsSync(path)||existsSync(join(root,id+'.json')))) throw Error('No pending run')
  const lock=path+'.lock'
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
  try {
  const recover=config?.checkpoint?recovery(path,signature):undefined
  const journal=join(root,id+'.jsonl')
  const log=(event:unknown)=>appendFileSync(journal,JSON.stringify(event)+'\n',{mode:0o600})
  log({schema:5,id,plan,signature})
  const resolved:Record<string,string>={}
  function connect(role:string,model?:Model) {
    if (config && !account && (!model || ![model.inputPrice,model.outputPrice,config.cost,config.requests].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0))) throw Error('Positive prices and per-model caps required')
    const spending=account && config?new Spending({requests:config.requests}):new Spending({requests:config?.requests??1,cost:config?.cost,inputPrice:model?.inputPrice,outputPrice:model?.outputPrice})
    const online=model && client(model,spending,fetch,role==='optimizer',false,event=>log({id,role,...event}))
    const solve:Solve=async (task,instruction,index,partial,taskId)=>{
      if (!online) {
        const item=[...discovery,...screen,...holdout].find(t=>t.id===taskId)
        if(!item) throw Error('Unknown offline task')
        const corrected=/boundary|counterexample|regression|correct/i.test(instruction)
        return {files:simulate && role==='worker' && !corrected?item.files:item.answer}
      }
      return online(task,instruction,index,partial)
    }
    const run=recover?recover(role,solve,spending):solve
    return {model:model?.model??'fixture',solve:model?trackModel(role,resolved,run):run,spending,cost:()=>account?spending.tokens:spending.cost}
  }
  const worker=connect('worker',config?.worker)
  const frontier=connect('frontier',config?.frontier)
  const reviewer=config?.reviewer?connect('reviewer',config.reviewer):undefined
  const optimizer=config?.optimizer?connect('optimizer',config.optimizer):undefined
  const spending=[worker.spending,frontier.spending,reviewer?.spending,optimizer?.spending]
  const {stages,finish}=stageUsage(execution,spending)
  const image=config?.image
  const verify=image ? async (_task:Task,files:Task['files'])=>(await sandbox(image,files)).passed : undefined
  const reuse=cachedGrade(grade)
  const spent=()=>worker.cost()+frontier.cost()+(reviewer?.cost()??0)+(optimizer?.cost()??0)
  const {shared,discoverySolve}=shareFirstDraft(worker.solve)
  let candidate=0
  const completed:{passed:number;cost:number;regressions:number}[]=[]
  const seedPasses=new Set<number>()
  async function score(flow:Workflow,tasks:Task[]) {
    const failures:Record<string,number>={public:0,private:0}
    if(tasks===discovery) candidate++
    let passed=0,cost=0,regressions=0
    for (const [index,task] of tasks.entries()) {

      progress?.(tasks===discovery?'탐색 '+candidate:'중간 검증',task.id,spent())
      const result=await trial(flow,task,tasks===discovery && config?.shareDraft?discoverySolve:worker.solve,tasks===discovery?reuse:grade,undefined,true,reviewer?.solve)
      if (result.passed && verify) result.passed=await verify(task,result.artifact)
      for (const [label,count] of Object.entries(result.diagnostics)) failures[label]=(failures[label]??0)+count
      if (!result.passed) {
        if (result.steps.some(step=>step.kind==='test' && step.pass)) failures.private++
        else failures.public++
      }
      if(tasks===discovery){
        if(candidate===1 && result.passed) seedPasses.add(index)
        if(!result.passed && seedPasses.has(index)) regressions++
      }
      passed+=Number(result.passed)
      cost+=config?result.steps.reduce((sum,s)=>sum+(account?(s.usage?.inputTokens??0)+(s.usage?.outputTokens??0):(s.usd??0)),0):result.steps.length
      log({task:task.id,flow:result.hash,passed:result.passed,steps:result.steps})
      if (tasks===discovery && dominated(index+1,tasks.length,passed,cost,completed,regressions)) {
        log({pruned:result.hash,passed})
        return {passed,cost,regressions,failures,evaluated:index+1,pruned:true}
      }
    }
    if (tasks===discovery) completed.push({passed,cost,regressions})
    return {passed,cost,regressions,failures,evaluated:tasks.length}
  }
  const search=await searchFlows(flow=>score(flow,discovery),candidates,seed,optimizer?async (parent,score)=>{
    progress?.("후보 제안",String(candidate),spent())
    const proposal=await optimizer.solve({prompt:JSON.stringify({parent,score}),files:{},example:[null,null]},'',0)
    return proposal.files
  }:undefined,selection,discovery.length)
  const {prompts}=search.winner.genome
  const winner=materialize(search.winner.genome)
  finish('discovery')
  const screening=await score(winner,screen)
  finish('screen')
  if (screening.passed!==screen.length) {
    const report={api:3,kind:'screening',format:'breeder-screening-v1',id,stopped:true,at:new Date().toISOString(),plan,signature,
      screening,search,resolved,usage:runUsage(execution,spending,shared),stages}
    publishReport(join(root,id+'.stopped.json'),report,log)
    if(recover) unlinkSync(path)
    return report
  }
  const baseline=single('baseline')
  const variants:Record<ArmId,()=>Workflow>={
    A:()=>baseline,
    B:()=>legacy,
    C:()=>branches([prompts[0]]),
    D:()=>materialize({...search.winner.genome,prompts:prompts.map(()=>'')}),
    E:()=>winner,
    F:()=>baseline,
    G:()=>winner,
    H:()=>branches(['','']),
    I:()=>{
      const index=parseInt(signature.slice(0,8),16)%search.history.length
      return materialize(search.history[index].genome)
    },
    J:()=>branches([''],true)
  }
  const arms=armIds(config?.controls).map(id=>({
    ...(id==='F'||id==='G'?frontier:worker),
    reviewer:reviewer?.solve,id,flow:graphOf(variants[id]()),adaptive:true
  }))
  if (config) {
    const dir=join(root,'..','used')
    mkdirSync(dir,{recursive:true,mode:0o700})
    const archive=join(root,'..','..','v2','used')
    if(config.final && holdoutIds.some(task=>existsSync(join(archive,task)))) throw Error('Final evaluation requires unused tasks')
    reserveHoldouts(dir,holdoutIds,id,!!config.final,!!resume)
  }
  const holdoutGrade=!config && (extended || !data) ? cachedGrade(grade) : grade
  const result=await arena(holdout,arms,holdoutGrade,execution.repeats,config?.parallel??1,verify,config?.caps,(task,arm)=>progress?.("최종 평가 "+arm,task,spent()))
  progress?.('집계',id,spent())
  const currentRate=armRate(result.scores,candidateArm)
  const savings=config?.savings?savingsDecision(result.rows,config.savings):undefined
  const summary={savings,account,shared,spent:spent(),paired:result.paired,matched:config?(account?{calls:result.matched.calls,ms:result.matched.ms}:result.matched):null,id,offline:!config,scores:account?result.scores.map(s=>({...s,perSuccess:null})):result.scores,gap:config?gap(armRate(result.scores,'A'),currentRate,armRate(result.scores,'F')):null}
  const transfer=prior?{project:source?.key,version:prior.plan.version,at:prior.at,
    previousRate:armRate(prior.summary.scores,candidateArm),currentRate,changedModel:prior.plan.config.worker.model!==config?.worker.model || prior.resolved?.worker!==resolved.worker}:null
  finish('holdout')
  const graphs=Object.fromEntries(arms.map(arm=>[arm.id,arm.flow]))
  const report={api:3,kind:'competition',id,graphs,stages,usage:runUsage(execution,spending,shared),resolved,transfer,lineage:[...lineage,...holdoutIds],at:new Date().toISOString(),format:'breeder-review-v4',plan,signature,summary,search,screening,rows:result.rows,
    spending}
  publishReport(join(root,id+'.json'),report,log)
  if (recover) unlinkSync(path)
  return summary
  } finally {unlinkSync(lock)}
}

// The caller holds the run lock. Only a report with a completed receipt is visible.
export function publishReport(file:string,report:object,log:(event:unknown)=>void) {
  if (existsSync(file)) throw Error('Report already exists')
  const temp=file+'.'+randomUUID()+'.tmp'
  try {
    writeFileSync(temp,JSON.stringify(report),{flag:'wx',mode:0o600})
    log({completed:true,hash:fingerprint(report)})
    renameSync(temp,file)
  } catch(error) {
    if (existsSync(temp)) unlinkSync(temp)
    throw error
  }
}

export function reserveHoldouts(dir:string,tasks:string[],id:string,final:boolean,resume:boolean) {
  const created:string[]=[]
  try {
    for(const task of tasks) {
      const path=join(dir,task)
      let fd:number
      try {
        fd=openSync(path,'wx',0o600)
      } catch(error) {
        if(!(error instanceof Error && 'code' in error && error.code==='EEXIST')) throw error
        if(final && (!resume || readFileSync(path,'utf8')!==id)) throw Error('Final evaluation requires unused tasks')
        continue
      }
      created.push(path)
      try {writeFileSync(fd,id)} finally {closeSync(fd)}
    }
  } catch(error) {
    const failures:unknown[]=[]
    for(const path of created) {
      try {unlinkSync(path)} catch(cleanup) {failures.push(cleanup)}
    }
    if(failures.length) throw new AggregateError([error,...failures],'Holdout reservation and rollback failed: '+String(error))
    throw error
  }
}

export function shareFirstDraft(solve:Solve){
  const drafts=new Map<string,ReturnType<Solve>>()
  const shared={calls:0,tokens:0,usd:0}
  const discoverySolve:Solve=async(task,instruction,index,partial)=>{
    if(index!==0 || partial) return solve(task,instruction,index,partial)
    const identity=fingerprint([task,instruction])
    const existing=drafts.get(identity)
    if(!existing){
      const pending=solve(task,instruction,index,partial)
      drafts.set(identity,pending)
      return pending
    }
    const output=await existing
    shared.calls++
    shared.tokens+=(output.usage?.inputTokens??0)+(output.usage?.outputTokens??0)
    shared.usd+=output.usd??0
    return {...output,cached:true}
  }
  return {shared,discoverySolve}
}
