import {parseArgs} from 'node:util'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {codeTasks,projects} from '../src/code-tasks'
import {flash} from './diagnostic-config'
import {client} from '../src/arena'
import {compareDesigns,type Planner} from '../src/design-study'
import type {Task} from '../src/workflow'
import {Spending} from '../src/spending'
import {evolveTools,measure,toolPolicy,type ToolPolicy} from '../src/tool-evolution'
import {checkIsolation,runHarness} from './harness-runner'
import {version} from '../package.json'

const {values}=parseArgs({args:process.argv.slice(2),options:{
  design:{type:'boolean'},'approve-paid':{type:'boolean'},'max-cost':{type:'string'},
}})
const live=values['approve-paid']===true
const cost=Number(values['max-cost'])
if (live && (!process.env.DEEPSEEK_API_KEY || !Number.isFinite(cost) || cost<=0))
  throw Error('Live studies require DEEPSEEK_API_KEY and --max-cost <USD>')
if (!live && values['max-cost']!==undefined) throw Error('Use --approve-paid for live studies')
const discovery=['pages','packs','bugfix-count']
const holdout=['hours','tier','shipment','blocks','feature-discount','refactor-label']
const tasks=new Map([...codeTasks,...projects].map(task=>[task.id,task]))
const requests=values.design ? projects.length*2*(3*8+4) : 8*(5*discovery.length+4*holdout.length)
const spending=live?new Spending({requests,cost,inputPrice:0.3,outputPrice:1.2}):undefined
const root=join(import.meta.dir,values.design?'../.cache/design-evolution':'../.cache/tool-evolution')
mkdirSync(root,{recursive:true})
const dir=mkdtempSync(join(root,'run-'))
console.log(dir,live?{model:flash.model,requests,cost}:'Offline replay only')
await checkIsolation()
const originals = new Set<string>()
let host:string|undefined
async function execute(task:Task,policy:ToolPolicy) {
  const run=await runHarness([task],['doc:baseline:~planning3'],live?flash.model:undefined,1,spending,{policy,originals})
  if (!run.version || (host && run.version!==host)) throw Error('Host or model changed')
  host=run.version
  return run.rows[0]
}

const fixture:Planner=async (_task,_instruction,index)=>{
  if (index===2) return {files:{
    first:{contract:3,preservation:4,verification:3,scope:4},
    second:{contract:4,preservation:4,verification:4,scope:3},
  }}
  return {files:{approach:index===0?'Correct the failing expression.':'Use the stated constraints to derive the replacement.',
    risk:'Preserve working inputs.',check:'Reproduce and rerun the example.'}}
}

try {
  if (values.design) {
    const planner=spending?client(flash,spending,fetch,'probes',true):fixture
    const result=await compareDesigns(projects,planner,(task,plan)=>{
      const policy=toolPolicy([])
      if (plan) policy.instruction='Use only this selected design as guidance, subject to the original task: '+JSON.stringify(plan)
      return execute(task,policy)
    },live)
    writeFileSync(join(dir,'report.json'),JSON.stringify({version,host,spending,...result},null,2))
    console.table(result.summary)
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
