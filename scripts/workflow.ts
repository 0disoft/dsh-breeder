import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { active, projectKey, readState, storage } from '../src/project-state'
import { compile, executeFlow, fingerprint, single } from '../src/workflow'
import { projects } from '../src/code-tasks'
import { version } from '../package.json'

const [action='demo',path='.',approval] = process.argv.slice(2)
const key = projectKey(resolve(path))
const root = join(homedir(),'.dsh-breeder','v2',key)
const legacy = single(active(readState(storage(false),key)))
const plan = {api:2,version,key,action,flow:compile(legacy),model:'fixture',permissions:['virtual'],requests:0}
const signature = fingerprint(plan)
mkdirSync(root,{recursive:true,mode:0o700})
if (action === 'migrate') {
  if (!approval) console.log({plan,signature})
  else {
    if (signature !== approval) throw Error('Migration plan changed')
    writeFileSync(join(root,'import.json'),JSON.stringify({legacy,enabled:false,policy:5,deployment:2}),{flag:'wx',mode:0o600})
  }
} else if (action === 'demo') {
  const file = join(root,randomUUID()+'.jsonl')
  const log = (event:unknown) => appendFileSync(file,JSON.stringify(event)+'\n',{mode:0o600})
  log({schema:4,plan,signature})
  const result = await executeFlow(legacy,async () => ({files:projects[0].answer}),log)
  log({format:'breeder-review-v3',completed:true,hash:result.hash})
  console.log(file)
} else throw Error('Unknown workflow action')
