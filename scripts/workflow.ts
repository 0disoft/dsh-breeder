import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { active, projectKey, readState, storage } from '../src/project-state'
import { compile, executeFlow, fingerprint, single } from '../src/workflow'
import { branches,trial } from '../src/workflow-run'
import { grade } from './harness-runner'
import { projects } from '../src/code-tasks'
import { sandbox } from './project-sandbox'
import { rollout } from './rollout'
import { compete } from './competition'
import { version } from '../package.json'

const [action='demo',path='.',approval,signatureArg,consent] = process.argv.slice(2)
const key = projectKey(resolve(action==='sandbox'?'.':path),process.env.BREEDER_TASK_TYPE || undefined)
const root = join(homedir(),'.dsh-breeder','v2',key)
const legacy = single(active(readState(storage(false),key)))
const flow = action==='demo' ? branches(['Solve','Check boundaries'],true) : legacy
const plan = {api:2,version,key,action,flow:compile(flow),model:'fixture',permissions:['virtual'],requests:0}
const signature = fingerprint(plan)
mkdirSync(root,{recursive:true,mode:0o700})
if (['deploy','rollback','run'].includes(action)) {
  console.log(await rollout(root,key,legacy,action,approval,signatureArg,consent))
} else if (action==='race') {
  console.log(await compete(root,key,legacy,approval?await Bun.file(approval).json():undefined,signatureArg,consent==='--approve-sources'))
} else if (action==='sandbox') {
  const {image,files}=await Bun.file(path).json()
  console.log(await sandbox(image,files))
} else if (action === 'migrate') {
  if (!approval) console.log({plan,signature})
  else {
    if (signature !== approval) throw Error('Migration plan changed')
    writeFileSync(join(root,'import.json'),JSON.stringify({legacy,enabled:false,policy:5,deployment:2}),{flag:'wx',mode:0o600})
  }
} else if (action === 'demo') {
  const file = join(root,randomUUID()+'.jsonl')
  const log = (event:unknown) => appendFileSync(file,JSON.stringify(event)+'\n',{mode:0o600})
  log({schema:4,plan,signature})
  const result = await trial(flow,projects[0],async () => ({files:projects[0].answer}),grade,log)
  log({format:'breeder-review-v3',completed:true,passed:result.passed,hash:result.hash})
  console.log(file)
} else throw Error('Unknown workflow action')
