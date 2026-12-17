import {randomUUID} from 'node:crypto'
import type {Workflow,Node,Step,Output,Driver} from './workflow'
import {digest} from './project-state'

export type GraphNode=Omit<Node,'from'> & {
  inputs:string[]; next?:string; onPass?:string; onFail?:string; maxVisits?:number
}
export type Graph={schema:2;entry:string;output:string;nodes:Record<string,GraphNode>;limits:{maxCalls:number;maxSteps:number}}
export type ExecutionStep=Step & {runId:string;instance:string;nodeId:string;parents:string[];inputHash:string;visit:number}
const starts=['solve','specify','inspect','hypothesize']
const local=['probe','test','select']
const valid=(n:number,max:number)=>Number.isSafeInteger(n)&&n>0&&n<=max
export function toGraph(flow:Workflow):Graph{
  const id=(i:number)=>'n'+i
  const nodes=Object.fromEntries(flow.nodes.map(({from,...node},i)=>[id(i),{
    ...node,inputs:from.map(id),...i<flow.nodes.length-1?{next:id(i+1)}:{}
  }]))
  return {schema:2,entry:id(0),output:id(flow.nodes.length-1),nodes,limits:{maxSteps:flow.nodes.length,maxCalls:flow.nodes.length}}
}
export function validateGraph(flow:Graph){
  const {nodes,limits,entry,output}=flow
  if(typeof entry!=="string"||typeof output!=="string"||flow.schema!==2||!nodes||Array.isArray(nodes)||!limits||!valid(limits.maxSteps,256)||
    !valid(limits.maxCalls,256)||!Object.hasOwn(nodes,entry)||!Object.hasOwn(nodes,output)) throw Error('Invalid graph')
  const ids=Object.keys(nodes)
  if(ids.length>256) throw Error('Too many graph nodes')
  if(!starts.includes(nodes[entry]?.kind)) throw Error('Invalid graph entry')
  const edges=new Map<string,string[]>()
  for(const id of ids){
    const n=nodes[id]
    if(!/^[a-zA-Z][\w-]{0,63}$/.test(id)||!n||![...starts,...local,'review','repair','finalize'].includes(n.kind)||
      Object.keys(n).some(k=>!["kind","instruction","when","inputs","next","onPass","onFail","maxVisits"].includes(k))||
      !valid(n.maxVisits??1,limits.maxSteps)||!Array.isArray(n.inputs)||new Set(n.inputs).size!==n.inputs.length||
      n.inputs.some(k=>typeof k!=='string'||!Object.hasOwn(nodes,k))||
      (n.kind==='select'? !n.inputs.length||n.inputs.some(k=>nodes[k].kind!=='test'):n.inputs.length!==Number(!starts.includes(n.kind)))||
      (n.when!==undefined&&(n.kind!=='review'||!['failure','evidence'].includes(n.when)))||
      (n.instruction!==undefined&&(typeof n.instruction!=='string'||n.instruction.length>1024))) throw Error('Invalid graph node '+id)
    const branch=n.onPass!==undefined||n.onFail!==undefined
    if(branch&&(!local.includes(n.kind)||n.next!==undefined)) throw Error('Invalid graph branch')
    const targets=branch?[n.onPass,n.onFail]:n.next===undefined?[]:[n.next]
    if((id===output)!==(targets.length===0)||!targets.every((v):v is string=>typeof v==='string'&&Object.hasOwn(nodes,v))) throw Error('Invalid graph edge')
    edges.set(id,targets)
  }
  const seen=new Set<string>()
  const pending=[entry]
  while(pending.length){
    const id=pending.pop()!
    if(seen.has(id)) continue
    seen.add(id)
    pending.push(...edges.get(id)!)
  }
  if(seen.size!==ids.length||nodes[entry].inputs.length) throw Error('Unreachable graph node')
  return digest(JSON.stringify(flow))
}

export async function executeGraph(flow:Graph,driver:Driver,log:(step:ExecutionStep)=>void,hash=validateGraph(flow)){
  const runId=randomUUID()
  const latest=new Map<string,{step:ExecutionStep;value:Output}>()
  const visits=new Map<string,number>()
  const steps:ExecutionStep[]=[]
  let id=flow.entry
  while(true){
    const n=flow.nodes[id]
    const index=steps.length
    const visit=(visits.get(id)??0)+1
    if(index>=flow.limits.maxSteps||visit>(n.maxVisits??1)) throw Error('Graph execution limit reached')
    visits.set(id,visit)
    const parents=n.inputs.map(key=>{
      const p=latest.get(key)
      if(!p) throw Error('Unavailable graph input '+key)
      return p
    })
    const start=performance.now()
    const inputs=parents.map(p=>p.value)
    const value=await driver({...n,from:parents.map(p=>p.step.index)},structuredClone(inputs),index)
    if(n.onPass!==undefined&&typeof value.pass!=='boolean') throw Error('Missing branch result')
    const step:ExecutionStep={runId,nodeId:id,instance:runId+'-'+index,parents:parents.map(p=>p.step.instance),
      inputHash:digest(JSON.stringify([n,inputs.map(i=>[i.files,i.pass])])),visit,index,kind:n.kind,hash:digest(JSON.stringify(value.files)),
      callId:value.callId,ms:performance.now()-start,usd:value.usd,model:value.model,usage:value.usage,pass:value.pass,cached:value.cached}
    steps.push(step)
    latest.set(id,{step,value})
    log(step)
    if(id===flow.output) return {hash,steps,output:value}
    id=n.next??(value.pass?n.onPass!:n.onFail!)
  }
}
