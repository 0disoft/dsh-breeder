import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {codeTasks,projects} from '../src/code-tasks'
import {defaultFor,type DefaultReview} from '../src/default-policy'
import {digest} from '../src/project-state'
import {Spending} from '../src/spending'
import {strategyDefinition} from '../src/strategy'
import {measure,toolPolicy} from '../src/tool-evolution'
import {versions} from '../src/versions'
import type {Task} from '../src/workflow'
import {flash} from './diagnostic-config'
import {checkIsolation,grade,runHarness} from './harness-runner'
import {repositorySuite,verifyRepository} from './repository-suite'
import type {Validation} from './review-default'

const {values}=parseArgs({args:process.argv.slice(2),options:{
  'approve-paid':{type:'boolean'},'approve-sources':{type:'string'},'max-cost':{type:'string'},
}})
const model='deepseek-v4.1-flash-1214'
const reference=defaultFor(model)
if (!reference) throw Error('Missing bundled general policy')
const suite=repositorySuite()
console.table(suite.provenance.map(({id,path,fix})=>({id,path,fix})))
console.log('Suite',suite.suiteHash)
const live=!!values['approve-paid']
const cost=Number(values['max-cost'])
if (live && (!process.env.DEEPSEEK_API_KEY || !Number.isFinite(cost) || cost<=0 ||
    values['approve-sources']!==suite.suiteHash)) throw Error('Review repository sources and provide --approve-sources <hash>, API key and --max-cost <USD>')
if (!live && values['max-cost']!==undefined) throw Error('Use --approve-paid for live studies')
const discovery=[...codeTasks,...projects].filter(t=>['pages','packs','bugfix-count'].includes(t.id))
const hash=(task:Task)=>digest(JSON.stringify([task.prompt,task.files]))
const all=[...discovery,...suite.tasks]
if (discovery.length!==3 || suite.tasks.length<5 || new Set(all.map(hash)).size!==all.length)
  throw Error('Missing or repeated tasks')
const candidates=['doc:baseline:~planning5','doc:baseline:~planning6','doc:baseline:~planning7'] as const
const requests=8*(discovery.length*candidates.length+4*suite.tasks.length)
const spending=live?new Spending({requests,cost,inputPrice:flash.inputPrice,outputPrice:flash.outputPrice}):undefined
const root=join(import.meta.dir,'../.cache/policy-study')
mkdirSync(root,{recursive:true})
const dir=mkdtempSync(join(root,'run-'))
console.log(dir,live?{model,requests,cost}:'Offline replay only')
await checkIsolation()
await verifyRepository(suite.tasks,grade)
const study={policy:toolPolicy([]),originals:new Set<string>()}
let host:string|undefined
async function execute(task:Task,strategy:DefaultReview['strategy']) {
  const run=await runHarness([task],[strategy],live?flash.model:undefined,1,spending,study)
  if (!run.version || host && host!==run.version) throw Error('Host or model changed')
  host=run.version
  const result=measure(run.rows[0],Object.keys(task.files))
  if (live && (!result.tokens || !Number.isSafeInteger(result.tokens))) throw Error('Missing measured usage')
  return result
}

const scores=[]
for (const strategy of candidates) {
  const rows=[]
  for (const task of discovery) rows.push(await execute(task,strategy))
  scores.push({strategy,passed:rows.filter(r=>r.complete).length,tokens:rows.reduce((n,r)=>n+(r.tokens??0),0)})
}
scores.sort((a,b)=>b.passed-a.passed || a.tokens-b.tokens)
const strategy=scores[0].strategy
const validation:Validation['validation']=[]
for (const task of suite.tasks) {
  const arm=(id:string,passed:boolean)=>({model:live?model:'offline-replay',strategy:id,passed,tokens:0,elapsedMs:0})
  // Require both candidate runs to pass whenever either baseline run passed.
  const baseline=arm(reference.strategy,false)
  const candidate=arm(strategy,true)
  for (const pair of [[baseline,candidate],[candidate,baseline]]) {
    for (const row of pair) {
      const result=await execute(task,row===baseline?reference.strategy:strategy)
      if (row===baseline) row.passed ||= result.complete
      else row.passed &&= result.complete
      row.tokens+=result.tokens??0
      row.elapsedMs+=result.elapsedMs
    }
  }
  validation.push({taskHash:hash(task),baseline,candidate})
}
const report={
  schema:1,model:live?model:'offline-replay',task:'bugfix',execution:'system-prompt',
  referenceStrategy:reference.strategy,referenceFingerprint:reference.fingerprint,
  strategy,definition:digest(strategyDefinition(strategy)),compatibility:versions,
  online:live,independent:true,discovery:discovery.map(hash),validation,
}
writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2))
writeFileSync(join(dir,'screen.json'),JSON.stringify({host,suite:suite.suiteHash,scores},null,2))
console.log({live,host,strategy,paired:validation.length,dir})
