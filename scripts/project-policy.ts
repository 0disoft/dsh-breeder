import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {writeFileSync,renameSync} from 'node:fs'
import {version} from '../package.json'
import {fingerprint,type Task} from '../src/workflow'
import {sessionTask,checkPartitions,type Virtual} from '../src/virtual'
import {joinTask,type Bundle} from '../src/experiment'
import {runPlan,runUsage,stageUsage} from '../src/run-contract'
import {client} from '../src/arena'
import {Spending} from '../src/spending'
import {cachedGrade,type Solve} from '../src/workflow-run'
import {diagnosticModel} from './hard-service'
import {executeDraft,metrics,rankGates,freezePolicy,type Policy} from './hard-adaptive'
import {grade,checkIsolation} from './harness-runner'
import type {Progress} from './race-job'

export function projectSets(input:(Virtual|Bundle)[]){
  if(!Array.isArray(input)||!input.length||input.length>256) throw Error('프로젝트 과제 1~256개를 입력하세요.')
  const rows=input.map(joinTask)
  const sets:{discovery:Task[];screen:Task[];holdout:Task[]}={discovery:[],screen:[],holdout:[]}
  const ids=new Set<string>()
  for(const row of rows){
    const task=sessionTask(row)
    if(ids.has(task.id)) throw Error('Duplicate project task')
    ids.add(task.id)
    sets[row.split].push({...task,publicProbes:task.publicProbes??[]})
  }
  checkPartitions(rows)
  if(Object.values(sets).some(tasks=>!tasks.length)) throw Error('탐색·중간 검증·독립 평가 과제가 각각 필요해요.')
  return sets
}

export async function projectPolicy(root:string,key:string,cases:(Virtual|Bundle)[],
  config?:Parameters<typeof diagnosticModel>[0],approval?:string,sources=false,progress?:Progress,mode:Policy='quality'){
  if(!['quality','economy','balanced','evidence'].includes(mode)||config?.checkpoint) throw Error('Unsupported project policy')
  const sets=projectSets(cases)
  const {account,model}=diagnosticModel(config)
  const worker=config?model.model:'fixture'
  const execution=runPlan('project',sets,config,{worker},true)
  if(config && config.requests<execution.budget.range!.minimum) throw Error('최소 요청 수 미달')
  const plan={api:3,version,key,suite:'project',custom:true,policy:mode,execution,offline:!config,deployable:false}
  const signature=fingerprint(plan)
  if(config&&!approval) return {plan,signature}
  if(config&&(approval!==signature||!sources)) throw Error('프로젝트 과제와 전송을 다시 승인하세요.')
  await checkIsolation()
  const id=randomUUID()
  const spending=new Spending({requests:config?.requests??1,...(config&&!account?
    {cost:config.cost,inputPrice:model.inputPrice,outputPrice:model.outputPrice}:{})})
  const online=config&&client(model,spending)
  const evaluate=cachedGrade(grade)
  const {stages,finish}=stageUsage(execution,[spending])
  async function collect(stage:keyof typeof sets,pack?:ReturnType<typeof freezePolicy>){
    const rows=[]
    for(const task of sets[stage]){
      progress?.(stage,task.id,account?spending.tokens:spending.cost)
      const solve:Solve=online??(async()=>({files:task.files,usage:{inputTokens:0,outputTokens:0}}))
      const {result,base,signals,flagged,decision}=await executeDraft(task,solve,evaluate,[],pack?.policy,!pack,pack?.policy,true)
      rows.push({task:task.id,base,signals,flagged,decision,full:metrics(result.passed,result.steps),hash:result.hash,steps:result.steps})
    }
    finish(stage)
    return rows
  }
  const discovery=await collect('discovery')
  const screen=await collect('screen')
  const selection=rankGates(discovery,screen)
  const pack=freezePolicy(mode,{...selection,families:{}},{},worker)
  const holdout=await collect('holdout',pack)
  const validation={count:holdout.length,passed:holdout.filter(r=>r.full.passed).length,
    baseline:holdout.filter(r=>r.base.passed).length,reviews:holdout.filter(r=>r.decision?.selected).length}
  const policy={schema:1,version,key,id,enabled:false,deployable:false,mode:execution.mode,
    dataset:execution.dataset,grader:'quickjs@3',policy:pack.policy,
    checks:Object.values(sets).flat().map(t=>({id:t.id,example:t.example,probes:t.publicProbes,privateHash:fingerprint(t.checks),promptHash:fingerprint(t.prompt.trim()),filesHash:fingerprint(t.files)})),
    validation,evidence:fingerprint([signature,discovery,screen,holdout])}
  const report={api:3,kind:'diagnostic',format:'breeder-project-v1',id,plan,signature,stages,
    usage:runUsage(execution,[spending]),discovery,screen,holdout,package:{...policy,digest:fingerprint(policy)}}
  const path=join(root,id+'.json')
  writeFileSync(path+'.tmp',JSON.stringify(report),{flag:'wx',mode:0o600})
  writeFileSync(join(root,id+'.diagnostic'),'',{flag:'wx',mode:0o600})
  renameSync(path+'.tmp',path)
  return {id,scores:true}
}
