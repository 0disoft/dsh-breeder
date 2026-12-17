import {mkdirSync,writeFileSync,appendFileSync,existsSync} from 'node:fs'
import {discovery,screen,holdout} from '../src/hard-suite'
import {trial,branches,type Solve} from '../src/workflow-run'
import {searchFlows,materialize} from '../src/workflow-search'
import {single,fingerprint,type Task} from '../src/workflow'
import {arena,client,type Model} from '../src/arena'
import {Spending} from '../src/spending'
import {grade,checkIsolation} from './harness-runner'

const action=process.argv[2]??'verify'
const dir=action==='adaptive'?'.cache/hard-adaptive-flash-1214':'.cache/hard-v1-flash-1214'
mkdirSync(dir,{recursive:true})
const flash:Model={provider:'deepseek',model:'deepseek-flash',inputPrice:0.3,outputPrice:1.2}
const searchMode=action==='search'
const spend=new Spending({requests:2000,cost:action==='adaptive'?1.8:searchMode?0.55:1.65,rates:{worker:flash,optimizer:flash},inputPrice:flash.inputPrice,outputPrice:flash.outputPrice})
let invalid=0
function solver(optimizer=false):Solve {
  const send:typeof fetch=Object.assign(async (url:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    const body=JSON.parse(String(init?.body))
    if(body.model!=='deepseek-flash') throw Error('Flash-only benchmark')
    body.thinking={type:'disabled'}
    body.messages[0].content+=optimizer?' Prefer one concise prompt and at most one review stage. No tools.':
      ' Return JSON with exactly keys rule.js and solution.js, both complete JS strings, no modules. Keep functions in their own files.'
    const data=JSON.stringify(body)
    const settle=spend.reserve(Buffer.byteLength(data)+512,2048,optimizer?'optimizer':'worker')
    const res=await fetch(url,{...init,body:data})
    if(res.ok){
      const result=await res.clone().json()
      if(result.model!==flash.model) throw Error('Unexpected response model')
      settle({inputTokens:result.usage.prompt_tokens,outputTokens:result.usage.completion_tokens})
    }
    return res
  },{preconnect:fetch.preconnect})
  const call=client(flash,new Spending({requests:2000}),send,optimizer)
  return async (task,instruction,index)=>{
    const out=await call(task,instruction,index)
    if(!optimizer && (!out.files || Object.keys(out.files).length!==2 || Object.keys(task.files).some(k=>typeof out.files[k]!=='string'||out.files[k].length>4096))){
      invalid++
      out.files={'rule.js':'','solution.js':''}
    }
    return out
  }
}
const worker=solver(),suggest=solver(true)
async function verify(tasks:Task[]){
  for(const task of tasks){
    const run=await trial(single('baseline'),task,async()=>({files:task.answer}),grade)
    if(!run.passed)throw Error('Bad reference '+task.id)
    const broken=await trial(single('baseline'),task,async()=>({files:task.files}),grade)
    if(broken.passed)throw Error('Trivial fixture '+task.id)
  }
  console.log('Verified',tasks.length)
}
await checkIsolation()
const dataset=fingerprint([...discovery,...screen])
if(action==='verify') await verify([...discovery,...screen,...holdout])
else if(action==='adaptive'){
  if(!process.argv.includes('--approve-paid'))throw Error('Paid mode requires approval')
  const {adaptive}=await import('./hard-adaptive')
  await adaptive(dir,worker,spend,()=>invalid)
}
else {
  if(!process.argv.includes('--approve-paid')||!['search','evaluate'].includes(action))throw Error('Paid mode requires approval')
  const path=dir+'/'+action+'.json'
  if(existsSync(path))throw Error('Already completed')
  const log=dir+'/'+action+'.jsonl'
  const record=(data:object)=>appendFileSync(log,JSON.stringify({...data,requests:spend.requests,cost:spend.cost,invalid})+'\n')
  if(searchMode){
    await verify([...discovery,...screen])
    writeFileSync(log,'',{flag:'wx'})
    let i=0
    const result=await searchFlows(async flow=>{
      const runs=await Promise.all(discovery.map(task=>trial(flow,task,worker,grade,undefined,true)))
      const score={passed:runs.filter(r=>r.passed).length,cost:runs.flatMap(r=>r.steps).reduce((a,s)=>a+(s.usd??0),0),
        failures:{public:runs.filter(r=>r.steps.at(-1)?.pass===false).length,private:runs.filter(r=>!r.passed&&r.steps.at(-1)?.pass).length}}
      console.log(++i,score.passed,spend.requests,spend.cost)
      record({flow,score})
      return score
    },16,undefined,async(parent,score)=>(await suggest({prompt:JSON.stringify({parent,score}),files:{},example:[null,null]},'',0)).files)
    const screening=await trial(materialize(result.winner.genome),screen[0],worker,grade,undefined,true)
    writeFileSync(path,JSON.stringify({model:flash.model,dataset,result,screening:screening.passed,spend,invalid}))
    console.log('screen',screening.passed,result.winner.genome)
  } else {
    const search=await Bun.file(dir+'/search.json').json()
    if(search.model!==flash.model || search.dataset!==dataset || holdout.length!==30)throw Error('Dataset mismatch')
    const genome=search.result.winner.genome
    const winner=materialize(genome)
    const baseline=single('baseline')
    const flows=[baseline,single('full'),branches([genome.prompts.at(-1)]),
      materialize({...genome,prompts:genome.prompts.map(()=>'')}),winner]
    const arms=flows.map((flow,i)=>({id:'ABCDE'[i],flow,model:flash.model,
      solve:worker,cost:()=>spend.cost,adaptive:true}))
    const caps={calls:4,usd:0.035}
    const reports=[]
    writeFileSync(log,'',{flag:'wx'})
    for(let i=0;i<holdout.length;i+=4){
      const group=await Promise.all(holdout.slice(i,i+4).map(async task=>{
        const run=await arena([task],arms,grade,2,4,undefined,caps)
        record({task:task.id,rows:run.rows})
        console.log(task.id,spend.requests,spend.cost.toFixed(4))
        return run.rows
      }))
      reports.push(...group.flat())
    }
    writeFileSync(path,JSON.stringify({model:flash.model,diagnostic:true,screening:search.screening,
      holdout:fingerprint(holdout),genome,caps,rows:reports,spend,invalid}))
  }
}
