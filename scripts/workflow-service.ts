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
import { sandbox } from './project-sandbox'
import { rollout } from './rollout'
import { compete } from './competition'
import { sessionTask } from '../src/virtual'
import { version } from '../package.json'

const validId=/^[a-f0-9-]{36}$/
export async function workflow(key:string,action:string,input:any={},approval?:string,sources=false) {
  const root=join(homedir(),'.dsh-breeder','v2',key)
  mkdirSync(root,{recursive:true,mode:0o700})
  const state=join(root,'deployment.json')
  if (action==='status') {
    const runs=readdirSync(root).filter(name=>name.endsWith('.json') && validId.test(name.slice(0,-5)))
      .map(name=>name.slice(0,-5))
    return {key,runs,environment:{platform:process.platform,bun:Bun.version,desktop:!!executable,docker:!!Bun.which('docker')},pending:readdirSync(root).filter(n=>n.endsWith('.resume')).map(n=>n.slice(0,-7)),deployment:existsSync(state)?JSON.parse(readFileSync(state,'utf8')):null}
  }
  if (action==='report') {
    if (typeof input.id!=='string'||!validId.test(input.id)) throw Error('Invalid report')
    return JSON.parse(readFileSync(join(root,input.id+'.json'),'utf8'))
  }
  if (action==='sandbox') return sandbox(input.image,input.files)
  const legacy=single(active(readState(storage(false),key)))
  if (action==='race') return compete(root,key,legacy,input.config,approval,sources,!input.config && input.simulate===true,input.resume)
  if (action==='verify') {
    const task=sessionTask(input.task)
    const result=await trial(single('baseline'),task,async()=>({files:task.files}),grade)
    return {...result,offline:true}
  }
  if (['deploy','rollback','run','compare'].includes(action)) {
    if (action==='deploy' && typeof input.id!=='string') throw Error('Select a run')
    return rollout(root,key,legacy,action,input.id,approval,sources?'--approve-sources':undefined,input.task)
  }
  const flow=action==='demo'?branches(['Solve','Check boundaries'],true):legacy
  const plan={api:2,version,key,action,flow:compile(flow),model:'fixture',permissions:['virtual'],requests:0}
  const signature=fingerprint(plan)
  if (action==='migrate') {
    if (!approval) return {plan,signature}
    if (signature!==approval) throw Error('Migration plan changed')
    writeFileSync(join(root,'import.json'),JSON.stringify({legacy,enabled:false,policy:5,deployment:2}),{flag:'wx',mode:0o600})
    return {imported:true,enabled:false}
  }
  if (action!=='demo') throw Error('Unknown workflow action')
  const file=join(root,randomUUID()+'.jsonl')
  const log=(event:unknown)=>appendFileSync(file,JSON.stringify(event)+String.fromCharCode(10),{mode:0o600})
  log({schema:4,plan,signature})
  const {passed,hash,steps}=await trial(flow,projects[0],async()=>({files:projects[0].answer}),grade,log)
  log({format:'breeder-review-v3',completed:true,passed,hash})
  return {passed,hash,steps,offline:true}
}
