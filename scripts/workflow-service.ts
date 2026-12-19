import {replay} from './policy-replay'
import {graphOf,joinTask,splitTask} from '../src/experiment'
import {sessionTask} from '../src/virtual'
import {caseList} from '../src/observations'
import {compareReports} from '../src/report-comparison'
import {routeWorkflow} from '../src/workflow-routing'
import {resumeInfo} from './recovery'
import {revalidate} from './project-release'
import {projectPolicy} from './project-policy'
import {diagnose} from './hard-service'
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { active, projectKey, readState, storage } from '../src/project-state'
import { compile, fingerprint, single } from '../src/workflow'
import { branches,trial } from '../src/workflow-run'
import { executable } from './desktop'
import { grade } from './harness-runner'
import { projects } from '../src/code-tasks'
import {quick,project,harbor} from './evaluators'
import {armRate,candidate as candidateArm} from '../src/competition-arms'
import { rollout,loadReport } from './rollout'
import { compete } from './competition'
import { version } from '../package.json'

const validId=/^[a-f0-9-]{36}$/
export async function workflow(key:string,action:string,input:any={},approval?:string,sources=false,progress?:import('./race-job').Progress) {
  const directory=join(homedir(),'.dsh-breeder','v3')
  if(input.task?.schema===5) input={...input,task:joinTask(input.task)}
  const route=input.auto===true && (action==='run'||action==='compare')?
    routeWorkflow(key,input.task.prompt,candidate=>{
      const file=join(directory,candidate,'deployment.json')
      return existsSync(file) && JSON.parse(readFileSync(file,'utf8')).percent>0
    }):undefined
  if(route) key=route.key
  const root=join(directory,key)
  mkdirSync(root,{recursive:true,mode:0o700})
  const state=join(root,'deployment.json')
  const archive=join(homedir(),'.dsh-breeder','v2',key)
  const historical=existsSync(archive)?readdirSync(archive):[]
  if(action==='seeds'){
    const found=new Map<string,{key:string;id:string;model:string;rate:number}>()
    for(const project of readdirSync(join(root,'..'),{withFileTypes:true})){
      if(!project.isDirectory()||!/^[a-f0-9]{64}$/.test(project.name)) continue
      const dir=join(root,'..',project.name)
      for(const file of readdirSync(dir)){
        if(!file.endsWith('.json')||!validId.test(file.slice(0,-5))) continue
        const id=file.slice(0,-5)
        try{
          const r=loadReport(dir,id,project.name,true,true)
          const model=r.resolved?.worker??r.plan.config.worker.model
          const identity=fingerprint([r.search.winner.hash,model,r.lineage])
          found.set(identity,{key:project.name,id,model,rate:armRate(r.summary.scores,candidateArm)})
        } catch {continue}
      }
    }
    return [...found.values()]
  }
  if (action==='status') {
    const current=readdirSync(root)
    const files=[...new Set([...current,...historical.filter(n=>n.endsWith('.json'))])]
    const archived=historical.filter(n=>!current.includes(n)&&n.endsWith('.json')).map(n=>n.split('.')[0]).filter(id=>validId.test(id))
    const stopped=files.filter(n=>n.endsWith('.stopped.json')).map(n=>n.slice(0,-13)).filter(id=>validId.test(id))
    const runs=files.filter(name=>name.endsWith('.json') && validId.test(name.slice(0,-5)))
      .map(name=>name.slice(0,-5))
    return {api:3,key,releases:runs.filter(id=>current.includes(id+'.release')),adaptivePending:current.filter(n=>n.endsWith(".adaptive")).map(n=>n.slice(0,-9)).filter(id=>validId.test(id)&&!runs.includes(id)),archived,legacyActive:existsSync(join(archive,'deployment.json')) && JSON.parse(readFileSync(join(archive,'deployment.json'),'utf8')).percent>0,runs:[...runs,...stopped],stopped,diagnostics:runs.filter(id=>existsSync(join(root,id+'.diagnostic'))||historical.includes(id+'.diagnostic')),environment:{platform:process.platform,bun:Bun.version,desktop:!!executable,docker:!!Bun.which('docker')},pending:files.filter(n=>n.endsWith('.resume')).map(n=>n.slice(0,-7)).filter(id=>!stopped.includes(id)&&!runs.includes(id)),deployment:existsSync(state)?JSON.parse(readFileSync(state,'utf8')):null}
  }
  function readReport(id:string){
    if(typeof id!=='string'||!validId.test(id)) throw Error('Invalid report')
    for(const dir of [root,archive]){
      for(const suffix of ['.stopped.json','.json']){
        const file=join(dir,id+suffix)
        if(existsSync(file)) return JSON.parse(readFileSync(file,'utf8'))
      }
    }
    throw Error('Unknown report')
  }
  if(action==='replay'){
    const report=readReport(input.id)
    if(report.id!==input.id || report.api!==3 || report.plan?.suite!=='adaptive') throw Error('v3 조건부 검토 기록을 선택하세요.')
    const legacy=!report.replayHash && !report.plan.policy && /^3[.][01][.]/.test(report.plan.version)
    const pairs=legacy?readFileSync(join(root,input.id+'.diagnostic','pairs.jsonl'),'utf8')
      .trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.name==='holdout'):undefined
    return replay(report,pairs)
  }
  if(action==='resumeInfo'){
    if(typeof input.id!=='string'||!validId.test(input.id)||existsSync(join(root,input.id+'.json'))) throw Error('Invalid resume')
    return resumeInfo(join(root,input.id+'.adaptive'))
  }
  if(action==='report') return readReport(input.id)
  if(action==='diff'){
    if(input.base===input.id) throw Error('서로 다른 두 기록을 선택하세요.')
    return compareReports(readReport(input.base),readReport(input.id))
  }
  if (action==='sandbox') return project(input)
  if(action==='harbor') return harbor(input)
  if(action==='race' && input.suite==='project'){
    if(input.revalidate) return revalidate(root,key,single(active(readState(storage(false),key))),input.revalidate,input.cases,input.config,approval,sources,progress)
    const cases=input.cases??caseList(storage(!input.config),key).filter(row=>row.schema===4)
    return projectPolicy(root,key,cases,input.config,approval,sources,progress,input.policy)
  }
  if(action==='race' && input.suite && input.suite!=='expanded') return diagnose(root,key,input.suite,input.config,approval,!input.config && input.simulate===true,progress,input.selection,input.policy,input.resume,input.generations)
  const legacy=single(active(readState(storage(false),key)))
  if (action==='race') return compete(root,key,legacy,input.config,approval,sources,!input.config && input.simulate===true,input.resume,progress,input.selection,input.suite==='expanded')
  if(action==='convert'){
    if(!input.flow&&!input.task) throw Error('Expected flow or task')
    return {api:3,flow:input.flow?graphOf(input.flow):undefined,task:input.task?splitTask(input.task):undefined}
  }
  if(action==='verify' && input.flow){
    const graph=graphOf(input.flow)
    const task=sessionTask(input.task)
    const result=await trial(graph,task,async()=>({files:task.files}),grade)
    return {api:3,offline:true,...result}
  }
  if (action==='verify') return {...await quick(input.task),offline:true}
  if (['deploy','rollback','run','compare'].includes(action)) {
    if (action==='deploy' && typeof input.id!=='string') throw Error('Select a run')
    const operation = action === 'rollback' && input.review ? (input.previous ? 'previous' : 'stop') : action
    return rollout(root,key,legacy,operation,input.id,approval,sources?'--approve-sources':undefined,input.task,route)
  }
  const flow=action==='demo'?branches(['Solve','Check boundaries'],true):legacy
  const bundles=action==='migrate'?caseList(storage(false),key).flatMap(row=>row.schema===4?[splitTask(row)]:[]):[]
  const plan={api:3,version,key,action,graph:graphOf(flow),cases:bundles.map(b=>b.manifest),archived:historical.filter(n=>n.endsWith('.json')).length,flow:compile(flow),model:'fixture',permissions:['virtual'],requests:0}
  const signature=fingerprint(plan)
  if (action==='migrate') {
    if (!approval) return {plan,signature}
    if (signature!==approval) throw Error('Migration plan changed')
    const target=join(root,'import-'+signature+'.json')
    const snapshot=JSON.stringify({plan,bundles,enabled:false,signature})
    if(!existsSync(target)) writeFileSync(target,snapshot,{flag:'wx',mode:0o600})
    else if(readFileSync(target,'utf8')!==snapshot) throw Error('Changed import')
    return {api:3,imported:true,enabled:false}
  }
  if (action!=='demo') throw Error('Unknown workflow action')
  const file=join(root,randomUUID()+'.jsonl')
  const log=(event:unknown)=>appendFileSync(file,JSON.stringify(event)+String.fromCharCode(10),{mode:0o600})
  log({schema:5,plan,signature})
  const {passed,hash,steps}=await trial(flow,projects[0],async()=>({files:projects[0].answer}),grade,log)
  log({format:'breeder-review-v4',completed:true,passed,hash})
  return {api:3,passed,hash,steps,offline:true}
}
