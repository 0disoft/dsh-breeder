import {fingerprint,type Task,type Workflow,compile} from './workflow'
import {toGraph,type Graph} from './graph'
import {sessionTask,type Virtual} from './virtual'
import type {Check} from './graders'
import {signEvidence} from './objective'

export type TaskSpec=Pick<Task,'id'|'prompt'|'files'|'example'>
export type ProbeSet={checks:Check[]}
export type EvaluationSpec={checks:Check[];answer?:Task['answer']}
export type DatasetManifest={digest:string;grader:"quickjs@3";split:Virtual['split'];family:string;task:string;probes:string;evaluation:string}
export type Bundle={schema:5;task:TaskSpec;probes:ProbeSet;evaluation:EvaluationSpec;manifest:DatasetManifest}

export function splitTask(input:Virtual):Bundle{
  const {id,prompt,files,example,publicProbes,checks}=sessionTask(input)
  const task={id,prompt,files,example}
  const probes={checks:publicProbes??[]}
  const evaluation={checks,...(input.answer?{answer:input.answer}:{})}
  const metadata={grader:'quickjs@3' as const,split:input.split,family:input.family,
    task:fingerprint(task),probes:fingerprint(probes),evaluation:fingerprint(evaluation)}
  return {schema:5,task,probes,evaluation,manifest:{...metadata,digest:fingerprint(metadata)}}
}

function fields(value:object,allowed:string[]){
  return value && !Array.isArray(value) && Object.keys(value).every(key=>allowed.includes(key))
}

export function joinTask(input:Bundle|Virtual):Virtual{
  if(input.schema===4) return input
  const {task,probes,evaluation,manifest}=input
  if(input.schema!==5 || !fields(input,['schema','task','probes','evaluation','manifest']) ||
      !fields(task,['id','files','prompt','example']) || !fields(probes,['checks']) ||
      !Array.isArray(probes.checks) || !fields(evaluation,['answer','checks']) ||
      !fields(manifest,['grader','split','family','task','probes','evaluation','digest']) ||
      manifest.grader!=='quickjs@3' || manifest.digest!==fingerprint({grader:manifest.grader,split:manifest.split,
        family:manifest.family,task:manifest.task,probes:manifest.probes,evaluation:manifest.evaluation}) ||
       manifest.task!==fingerprint(task)||manifest.probes!==fingerprint(probes)||
      manifest.evaluation!==fingerprint(evaluation)) throw Error('Task manifest mismatch')
  const row={schema:4 as const,task:task.id,prompt:task.prompt,files:task.files,example:task.example,
    split:manifest.split,family:manifest.family,...(probes.checks.length?{publicProbes:probes.checks}:{}),
    checks:evaluation.checks,...(Object.hasOwn(evaluation,"answer")?{answer:evaluation.answer}:{})}
  sessionTask(row as Virtual)
  return row as Virtual
}

export function graphOf(flow:Workflow|Graph){
  compile(flow)
  return flow.schema===1?toGraph(flow):flow
}

export type Experiment={candidate:string;baselines:string[];arms:string[];repeats:number;tasks:string[]}
type Trial={arm:string;task:string;repeat:number;passed:boolean;exhausted?:boolean}
export function checkEvidence(spec:Experiment,rows:Trial[]){
  const {candidate,baselines,arms,repeats,tasks}=spec
  const required=[candidate,...baselines]
  if(![...arms,...tasks].every(id=>typeof id==='string'&&id.length>0)||!Number.isSafeInteger(repeats)||repeats<1||!baselines.length||new Set(required).size!==required.length||
    new Set(arms).size!==arms.length||new Set(tasks).size!==tasks.length||
    !required.every(id=>arms.includes(id))||rows.length!==arms.length*repeats*tasks.length)
    throw Error('Incomplete experiment')
  const index=new Map<string,boolean>()
  const key=(task:string,arm:string,i:number)=>JSON.stringify([task,arm,i])
  for(const row of rows){
    const k=key(row.task,row.arm,row.repeat)
    if(index.has(k)||typeof row.passed!=='boolean'||!arms.includes(row.arm)||!tasks.includes(row.task)||
      !Number.isInteger(row.repeat)||row.repeat<0||row.repeat>=repeats) throw Error('Incomplete experiment')
    if(required.includes(row.arm)&&row.exhausted!==false) throw Error('Incomplete budget comparison')
    index.set(k,row.passed)
  }
  return qualifiesForRelease(tasks,baselines,candidate,repeats,(task,arm,i)=>index.get(key(task,arm,i)))
}

export function qualifiesForRelease(tasks:readonly string[],baselines:readonly string[],candidate:string,
  repeats:number,passed:(task:string,arm:string,repeat:number)=>boolean|undefined){
  return tasks.length>=8&&baselines.every(b=>{
    let wins=0
    for(const t of tasks){
      let gain=false
      for(let i=0;i<repeats;i++){
        const before=passed(t,b,i),after=passed(t,candidate,i)
        if(before===undefined || after===undefined || (before&&!after)) return false
        if(!before&&after) gain=true
      }
      if(gain) wins++
    }
    return wins>=6&&signEvidence(wins,0,baselines.length)==='verified'
  })
}
