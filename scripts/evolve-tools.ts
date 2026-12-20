import {parseArgs} from 'node:util'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {codeTasks,projects} from '../src/code-tasks'
import {flashAlias} from '../src/flash-model'
import {Spending} from '../src/spending'
import {evolveTools,measure} from '../src/tool-evolution'
import {checkIsolation,runHarness} from './harness-runner'
import {version} from '../package.json'

const {values}=parseArgs({args:process.argv.slice(2),options:{
  'approve-paid':{type:'boolean'},'max-cost':{type:'string'},
}})
const live=values['approve-paid']===true
const cost=Number(values['max-cost'])
if (live && (!process.env.DEEPSEEK_API_KEY || !Number.isFinite(cost) || cost<=0))
  throw Error('Live studies require DEEPSEEK_API_KEY and --max-cost <USD>')
if (!live && values['max-cost']!==undefined) throw Error('Use --approve-paid for live studies')
const discovery=['pages','packs','bugfix-count']
const holdout=['hours','tier','shipment','blocks','feature-discount','refactor-label']
const tasks=new Map([...codeTasks,...projects].map(task=>[task.id,task]))
const requests=8*(5*discovery.length+4*holdout.length)
const spending=live?new Spending({requests,cost,inputPrice:0.3,outputPrice:1.2}):undefined
const root=join(import.meta.dir,'../.cache/tool-evolution')
mkdirSync(root,{recursive:true})
const dir=mkdtempSync(join(root,'run-'))
console.log(dir,live?{model:flashAlias,requests,cost}:'Offline replay only')
await checkIsolation()
const originals = new Set<string>()
let host:string|undefined
try {
  const result=await evolveTools(discovery,holdout,live,async(policy,id)=>{
    const task=tasks.get(id)
    if (!task) throw Error('Unknown tool task')
    const run=await runHarness([task],['doc:baseline:~planning3'],live?flashAlias:undefined,1,spending,{policy,originals})
    if (!run.version || (host && run.version!==host)) throw Error('Host or model changed')
    host=run.version
    return measure(run.rows[0],Object.keys(task.files))
  })
  writeFileSync(join(dir,'report.json'),JSON.stringify({version,host,spending,...result},null,2))
  console.table([result.baseline,result.selected])
  console.log({finalist:result.finalist.genes,recommended:result.recommended,offline:result.offline})
} finally {
  if (spending) writeFileSync(join(dir,'usage.json'),JSON.stringify(spending))
}
