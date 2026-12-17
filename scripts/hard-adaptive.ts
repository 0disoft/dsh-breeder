import {appendFileSync, writeFileSync} from 'node:fs'
import {discovery, screen, holdout} from '../src/hard-suite'
import {matches} from '../src/graders'
import {trial, type Grade, type Solve} from '../src/workflow-run'
import {materialize} from '../src/workflow-plan'
import {single, fingerprint, type Task, type Step} from '../src/workflow'
import {grade} from './harness-runner'
import type {Spending} from '../src/spending'

type Signals = {failed:boolean, length:number, branches:number}
type Gate = {length:number, branches:number}
export function review(s:Signals, gate:Gate) {
  return s.failed || s.length >= gate.length || s.branches >= gate.branches
}

const full = materialize({prompts:[''],review:true,routes:[{start:'solve',steps:['review','repair']}]})
function metrics(passed:boolean, steps:Step[]) {
  return {passed, tokens:steps.reduce((n,s)=>n+(s.usage?s.usage.inputTokens+s.usage.outputTokens:0),0),
    cost:steps.reduce((n,s)=>n+(s.usd??0),0)}
}

async function pair(task:Task, repeat:number, worker:Solve, grade:Grade, gate?:Gate) {
  const {prompt,files,example}=task
  const draft=await worker({prompt,files,example},'',0)
  if(!draft.usage) throw Error('Missing usage')
  const [pub,nil]=await grade(draft.files,[example[0],null])
  const code=draft.files['solution.js']
  const signals={
    failed:!matches(example,pub,[]) || !matches([null,null],nil,[]) || !code.includes('probe'),
    length:draft.usage.outputTokens,
    branches:(code.match(/\b(if|for|while|case|catch)\b|\?|&&|\|\|/g)??[]).length
  }
  // Freeze routing before any private grading. The control always runs, sharing the draft.
  const selected=gate && review(signals,gate)
  const solve:Solve=async()=>draft
  const always=await trial(full,task,solve,grade,undefined,true,worker)
  const base=await trial(single('baseline'),task,solve,grade)
  if(base.steps[0].hash!==always.steps[0].hash) throw Error('Draft mismatch')
  return {id:task.id,repeat,signals,selected,base:metrics(base.passed,base.steps),full:metrics(always.passed,always.steps)}
}
type Row=Awaited<ReturnType<typeof pair>>
export function score(rows:Row[],gate?:Gate | false) {
  let passed=0,tokens=0,cost=0,reviews=0
  for(const row of rows) {
    const use=gate===undefined || (gate!==false && review(row.signals,gate))
    const result=use?row.full:row.base
    if(use) reviews++
    if(result.passed) passed++
    tokens+=result.tokens
    cost+=result.cost
  }
  return {gate,passed,tokens,cost,reviews}
}

export async function adaptive(dir:string,worker:Solve,spend:Spending,invalid:()=>number,model='deepseek-flash',tick?:(phase:string,task:string)=>void,evaluate:Grade=grade) {
  const log=dir+'/pairs.jsonl'
  writeFileSync(log,'',{flag:'wx'})
  async function collect(name:string,tasks:Task[],count:number,gate?:Gate) {
    const jobs=tasks.flatMap(task=>Array.from({length:count},(_,i)=>({task,i})))
    const rows:Row[]=[]
    for(let i=0;i<jobs.length;i+=6) {
      tick?.(name,String(i+1))
      rows.push(...await Promise.all(jobs.slice(i,i+6).map(async job=>{
        const row=await pair(job.task,job.i,worker,evaluate,gate)
        appendFileSync(log,JSON.stringify({name,...row})+'\n')
        return row
      })))
      console.log(name,rows.length,spend.requests,spend.cost.toFixed(5))
    }
    return rows
  }
  const train=await collect('search',discovery,6)
  const candidates=[180,250,350,500,2049].flatMap(length=>
    [4,7,10,15,9999].map(branches=>score(train,{length,branches})))
  const ranked=candidates.sort((a,b)=>b.passed-a.passed || a.tokens-b.tokens)
  const gate=ranked[0]?.gate
  if(!gate) throw Error('Missing review policy')
  console.log('winner',ranked[0],'always',score(train))
  const validation=await collect('screen',screen,4,gate)
  const search={gate,candidates,train:score(train),validation:score(validation,gate),control:score(validation)}
  writeFileSync(dir+'/search.json',JSON.stringify(search))
  const rows=await collect('holdout',holdout,4,gate)
  const summary={model,dataset:fingerprint(holdout),count:rows.length,
    base:score(rows,false),always:score(rows),conditional:score(rows,gate),spend,invalid:invalid()}
  writeFileSync(dir+'/result.json',JSON.stringify(summary,null,2))
  console.log(summary)
}
