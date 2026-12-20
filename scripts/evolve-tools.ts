import {parseArgs} from 'node:util'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {codeTasks,projects} from '../src/code-tasks'
import {flash} from './diagnostic-config'
import {client} from '../src/arena'
import {compareDesigns,type Planner} from '../src/design-study'
import type {Check} from '../src/graders'
import type {Task} from '../src/workflow'
import {Spending} from '../src/spending'
import {evolveTools,measure,toolPolicy,type ToolPolicy} from '../src/tool-evolution'
import {checkIsolation,grade,runHarness} from './harness-runner'
import {repositorySuite,verifyRepository,repositorySummary} from './repository-suite'
import {version} from '../package.json'

const {values}=parseArgs({args:process.argv.slice(2),options:{
  repository:{type:'boolean'},'approve-sources':{type:'string'},
  adaptive:{type:'boolean'},design:{type:'boolean'},'approve-paid':{type:'boolean'},'max-cost':{type:'string'},
}})
const live=values['approve-paid']===true
const cost=Number(values['max-cost'])
if (live && (!process.env.DEEPSEEK_API_KEY || !Number.isFinite(cost) || cost<=0))
  throw Error('Live studies require DEEPSEEK_API_KEY and --max-cost <USD>')
if (!live && values['max-cost']!==undefined) throw Error('Use --approve-paid for live studies')
const discovery=['pages','packs','bugfix-count']
const holdout=['hours','tier','shipment','blocks','feature-discount','refactor-label']
const tasks=new Map([...codeTasks,...projects].map(task=>[task.id,task]))
const repository=values.repository?repositorySuite():undefined
const adaptive=!!repository || values.adaptive
const design=adaptive || values.design
if (repository) {
  console.table(repository.provenance.map(({id,path,fix})=>({id,path,fix})))
  console.log('Suite',repository.suiteHash)
  if(live && values['approve-sources']!==repository.suiteHash)
    throw Error('Review the pinned repository excerpts first. Supply --approve-sources <suite hash> to send them.')
}
const probes:Record<string,Check[]>={
  'bugfix-count':[[3,15],[-4,true,'throws@1']],
  'feature-discount':[[60,60],[200,180]],
  'refactor-label':[[1,'ID-1'],[-2,'ID--2']],
}
const suite=repository?.tasks ?? (adaptive?[codeTasks[0],...projects].map(task=>({
  ...task, publicProbes:probes[task.id]
})):projects)
// Eight implementation turns per arm, plus single (1), pair (3) and adaptive (up to 5).
const requests=design ? suite.length*2*(adaptive?4*8+9:3*8+4) : 8*(5*discovery.length+4*holdout.length)
const spending=live?new Spending({requests,cost,inputPrice:0.3,outputPrice:1.2}):undefined
const root=join(import.meta.dir,repository?'../.cache/repository-benchmark':design?'../.cache/design-evolution':'../.cache/tool-evolution')
mkdirSync(root,{recursive:true})
const dir=mkdtempSync(join(root,'run-'))
console.log(dir,live?{model:flash.model,requests,cost}:'Offline replay only')
await checkIsolation()
if (repository) await verifyRepository(suite,grade)
const originals = new Set<string>()
let host:string|undefined
async function execute(task:Task,policy:ToolPolicy) {
  const run=await runHarness([task],['doc:baseline:~planning3'],live?flash.model:undefined,1,spending,{policy,originals})
  if (!run.version || (host && run.version!==host)) throw Error('Host or model changed')
  host=run.version
  return run.rows[0]
}

const fixture:Planner=async (_task,_instruction,index)=>{
  if (repository && index>=3) {
    // Exercise the prototype branch with fixed stubs, without consulting the reference revision.
    return {files:{source:index===3?'function solve(x){return x}':'function solve(x){return null}'}}
  }
  if (adaptive && index>=3) {
    const source=index===3 ? 'function solve(x){return x}' :
      _task.prompt.includes('Reject negative') ? 'function solve(x){if(x<0)throw Error();return x*5}' :
      _task.prompt.includes('discount') ? 'function solve(x){return x>=100 ? x*0.9 : x}' :
      'function solve(x){return "ID-"+x}'
    return {files:{source}}
  }
  if (index===2) return {files:{
    first:{contract:adaptive?4:3,preservation:4,verification:3,scope:4},
    second:{contract:4,preservation:4,verification:4,scope:3},
  }}
  return {files:{approach:index===0?'Correct the failing expression.':'Use the stated constraints to derive the replacement.',
    risk:'Preserve working inputs.',check:'Reproduce and rerun the example.'}}
}

try {
  if (design) {
    const planner=spending?client(flash,spending,fetch,'probes',true):fixture
    const result=await compareDesigns(suite,planner,(task,plan)=>{
      const policy=toolPolicy([])
      if (plan) policy.instruction='Use only this selected design as guidance, subject to the original task: '+JSON.stringify(plan)
      return execute(task,policy)
    },live,adaptive?grade:undefined)
    const evidence=repository && {
      suiteHash:repository.suiteHash,provenance:repository.provenance,
      paired:repositorySummary(suite,result.rows),referenceReplay:!live,
    }
    writeFileSync(join(dir,'report.json'),JSON.stringify({version,host,spending,repository:evidence,...result},null,2))
    console.table(result.summary)
    if (evidence) console.table(evidence.paired)
    if (result.adaptiveResult) console.log(result.adaptiveResult)
    console.log({qualityGain:result.qualityGain,offline:result.offline,regressions:result.regressions})
  } else {
    const result=await evolveTools(discovery,holdout,live,async(policy,id)=>{
      const task=tasks.get(id)
      if (!task) throw Error('Unknown tool task')
      return measure(await execute(task,policy),Object.keys(task.files))
    })
    writeFileSync(join(dir,'report.json'),JSON.stringify({version,host,spending,...result},null,2))
    console.table([result.baseline,result.selected])
    console.log({finalist:result.finalist.genes,recommended:result.recommended,offline:result.offline})
  }
} finally {
  if (spending) writeFileSync(join(dir,'usage.json'),JSON.stringify(spending))
}
