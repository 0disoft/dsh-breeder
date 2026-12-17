import {repeats,hardCaps} from '../src/run-contract'
import {mkdirSync,writeFileSync,appendFileSync,existsSync} from 'node:fs'
import {discovery,screen,holdout,adaptiveDiscovery,adaptiveScreen} from '../src/hard-suite'
import {trial,branches,cachedGrade,type Grade,type Solve} from '../src/workflow-run'
import {type Selection,searchFlows,materialize} from '../src/workflow-search'
import {single,fingerprint,type Task} from '../src/workflow'
import {arena,client,type Model} from '../src/arena'
import {Spending} from '../src/spending'
import {grade} from './harness-runner'

import {adaptive} from './hard-adaptive'
import type {Progress} from './race-job'

export const flash:Model={provider:'deepseek',model:'deepseek-flash',inputPrice:0.3,outputPrice:1.2}
export async function verify(tasks:Task[]){
  for(const task of tasks){
    const run=await trial(single('baseline'),task,async()=>({files:task.answer}),grade)
    if(!run.passed)throw Error('Bad reference '+task.id)
    const broken=await trial(single('baseline'),task,async()=>({files:task.files}),grade)
    if(broken.passed)throw Error('Trivial fixture '+task.id)
  }
  console.log('Verified',tasks.length)
}

export function hardEngine(dir:string,model:Model,spend:Spending,offline=false,simulate=false,progress?:Progress,selection?:Selection,finish?:(stage:'discovery'|'screen')=>void,options:{rounds?:number;resume?:boolean;recover?:ReturnType<typeof import('./recovery').recovery>}={}) {
  const account=model.provider==='deepseek-account'
  if(!offline && !(account ? /flash/i.test(model.model) && !/pro/i.test(model.model) :
    model.provider==='deepseek' && model.model===flash.model)) throw Error('Flash 전용 진단입니다.')
  if(offline) model={...model,model:"fixture"}
  mkdirSync(dir,{recursive:true,mode:0o700})
  // Limit concurrent QuickJS hosts so wall-clock guest limits stay meaningful.
  let tail=Promise.resolve()
  const serial:Grade=(files,inputs)=>{
    const work=tail.then(()=>grade(files,inputs))
    tail=work.then(()=>{},()=>{})
    return work
  }
  const evaluate=offline?cachedGrade(serial):serial
  const tick=(phase:string,task:string)=>progress?.(phase,task,account?spend.tokens:spend.cost)
  let invalid=0
  function solver(optimizer:boolean|'probes'=false):Solve {
    const raw=client(model,spend,fetch,optimizer,true)
    const call=options.recover && optimizer!==true?options.recover(optimizer?'probes':'worker',raw,spend):raw
    return async (task,instruction,index,partial)=>{
      if(offline){
        const item=[...adaptiveDiscovery,...adaptiveScreen,...holdout].find(t=>t.prompt===task.prompt)
        if(!item) throw Error('Unknown fixture')
        return {files:simulate && !index?item.files:item.answer,usage:{inputTokens:0,outputTokens:0},model:'fixture'}
      }
      const out=await call(task,instruction,index,partial)
      if(out.model!==model.model) throw Error('Unexpected response model')
      if(!optimizer && !partial && (!out.files || Object.keys(out.files).length!==2 ||
        Object.keys(task.files).some(k=>typeof out.files[k]!=='string'||out.files[k].length>4096))){
        invalid++
        out.files={'rule.js':'','solution.js':''}
      }
      return out
    }
  }
  const worker=solver(),suggest=solver(true),propose=offline?undefined:solver('probes')
  const dataset=fingerprint([...discovery,...screen])
  return async (action:'search'|'evaluate'|'adaptive',mode?:import('./hard-adaptive').Policy)=>{
    if(action==='adaptive') return adaptive(dir,worker,spend,()=>invalid,model.model,tick,evaluate,finish,propose,mode,options.rounds,options.resume,options.recover?.complete)
    const searchMode=action==='search'
    const path=dir+'/'+action+'.json'
    if(existsSync(path))throw Error('Already completed')
    const log=dir+'/'+action+'.jsonl'
    const record=(data:object)=>appendFileSync(log,JSON.stringify({...data,requests:spend.requests,cost:spend.cost,invalid})+'\n')
    if(searchMode){
      await verify([...discovery,...screen])
      writeFileSync(log,'',{flag:'wx'})
      let i=0
      let seedPasses:boolean[]|undefined
      const result=await searchFlows(async flow=>{
        tick('탐색',String(i+1))
        const runs=await Promise.all(discovery.map(task=>trial(flow,task,worker,evaluate,undefined,true,worker,true)))
        seedPasses??=runs.map(r=>r.passed)
        const regressions=runs.filter((r,index)=>seedPasses?.[index]&&!r.passed).length
        const score={regressions,passed:runs.filter(r=>r.passed).length,cost:runs.flatMap(r=>r.steps).reduce((a,s)=>a+(s.usd??((s.usage?.inputTokens??0)+(s.usage?.outputTokens??0))),0),
          failures:{public:runs.filter(r=>r.steps.at(-1)?.pass===false).length,private:runs.filter(r=>!r.passed&&r.steps.at(-1)?.pass).length}}
        console.log(++i,score.passed,spend.requests,spend.cost)
        record({flow,score})
        return score
      },16,undefined,offline?undefined:async(parent,score)=>(await suggest({prompt:JSON.stringify({parent,score}),files:{},example:[null,null]},'',0)).files,selection,discovery.length)
      finish?.('discovery')
      const screening=await trial(materialize(result.winner.genome),screen[0],worker,evaluate,undefined,true,worker,true)
      finish?.('screen')
      writeFileSync(path,JSON.stringify({model:model.model,dataset,result,screening:screening.passed,spend,invalid}))
      console.log('screen',screening.passed,result.winner.genome)
    } else {
      const search=await Bun.file(dir+'/search.json').json()
      if(search.model!==model.model || search.dataset!==dataset || holdout.length!==30)throw Error('Dataset mismatch')
      const genome=search.result.winner.genome
      const winner=materialize(genome)
      const baseline=single('baseline')
      const flows=[baseline,single('full'),branches([genome.prompts.at(-1)]),
        materialize({...genome,prompts:genome.prompts.map(()=>'')}),winner]
      const arms=flows.map((flow,i)=>({id:'ABCDE'[i],flow,model:model.model,
        solve:worker,hard:true,cost:()=>account?spend.tokens:spend.cost,adaptive:true}))
      const caps=hardCaps(account)
      const reports=[]
      writeFileSync(log,'',{flag:'wx'})
      for(let i=0;i<holdout.length;i+=4){
        tick('독립 평가',String(i+1))
        const group=await Promise.all(holdout.slice(i,i+4).map(async task=>{
          const run=await arena([task],arms,evaluate,repeats.hard,4,undefined,caps)
          record({task:task.id,rows:run.rows})
          console.log(task.id,spend.requests,spend.cost.toFixed(4))
          return run.rows
        }))
        reports.push(...group.flat())
      }
      writeFileSync(path,JSON.stringify({model:model.model,diagnostic:true,screening:search.screening,
        holdout:fingerprint(holdout),genome,caps,rows:reports,spend,invalid}))
    }
  }
}
