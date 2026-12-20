import {needsThird,screenTools,summarize,type Attempt} from "./policy-comparison"
import {appendFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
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
const designs=[
  ['doc:baseline:~planning6','doc:baseline:~planning9'],
  ['doc:baseline:~planning8','doc:baseline:~planning10'],
] as const
const requests=8*(discovery.length*designs.length*2+6*suite.tasks.length)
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
  appendFileSync(join(dir,'rows.jsonl'),JSON.stringify({strategy,host,...result,ledger:spending?.ledger.harness})+'\n')
  return result
}

const scores=[]
const comparisons=[]
for (const [original,batched] of designs) {
  const control=[], variant=[]
  for (const [i,task] of discovery.entries()) {
    const order=i%2 ? [batched,original] : [original,batched]
    for (const id of order) {
      const row=await execute(task,id)
      if (id===original) control.push(row)
      else variant.push(row)
    }
  }
  const comparison=screenTools(control,variant)
  comparisons.push({original,batched,...comparison})
  scores.push({strategy:original,...comparison.control})
  if (comparison.eligible) scores.push({strategy:batched,...comparison.variant})
}
scores.sort((a,b)=>b.complete-a.complete || (a.tokens??0)-(b.tokens??0) || a.requests-b.requests || (live ? a.elapsedMs-b.elapsedMs : 0))
const strategy=scores[0].strategy
writeFileSync(join(dir,'screen.json'),JSON.stringify({host,suite:suite.suiteHash,scores,comparisons},null,2))
const validation:Validation['validation']=[]
const measuredModel=live?model:'offline-replay'
for (const [index,task] of suite.tasks.entries()) {
  const baseline:Attempt[]=[], candidate:Attempt[]=[]
  for (let round=0;round<3;round++) {
    if (round===2 && !needsThird(baseline) && !needsThird(candidate)) break
    const order=(round+index)%2 ? [candidate,baseline] : [baseline,candidate]
    for (const arm of order) {
      const result=await execute(task,arm===baseline?reference.strategy:strategy)
      arm.push({passed:result.complete,tokens:result.tokens??0,elapsedMs:result.elapsedMs})
    }
  }
  validation.push({
    taskHash:hash(task),
    baseline:{model:measuredModel,strategy:reference.strategy,attempts:baseline,...summarize(baseline)},
    candidate:{model:measuredModel,strategy,attempts:candidate,...summarize(candidate)},
  })
}
const report={
  schema:1,protocol:'paired-majority-v1',model:measuredModel,task:'bugfix',execution:'system-prompt',
  referenceStrategy:reference.strategy,referenceFingerprint:reference.fingerprint,
  strategy,definition:digest(strategyDefinition(strategy)),compatibility:versions,
  online:live,independent:true,discovery:discovery.map(hash),validation,
}
writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2))
console.log({ledger:spending?.ledger.harness,rechecked:validation.filter(row=>row.baseline.attempts?.length===3).length})
console.log({live,host,strategy,paired:validation.length,dir})
