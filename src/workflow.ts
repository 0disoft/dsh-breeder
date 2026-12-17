import {executeGraph,toGraph,validateGraph,type Graph} from './graph'
import { digest } from './project-state'
import { strategies } from './strategy'
import type { codeTasks } from './code-tasks'
import type { Usage } from './index'

export type Task = typeof codeTasks[number] & {publicProbes?:import('./graders').Check[]}
export type Files = Task['files']
export type ReviewCondition='failure'|'evidence'
export type Node = {when?:ReviewCondition; kind:'specify'|'inspect'|'hypothesize'|'probe'|'repair'|'finalize'|'solve'|'review'|'test'|'select'; from:number[]; instruction?:string}
export type Workflow = {schema:1; nodes:Node[]}
export type Step = {callId?:string; index:number; kind:Node['kind']; hash:string; ms:number; usd?:number; model?:string; usage?:Usage; pass?:boolean; cached?:boolean}
export type Output = {callId?:string; files:Files; invalidPatch?:boolean; pass?:boolean; usd?:number; model?:string; usage?:Usage; cached?:boolean}
export type Driver = (node:Node, inputs:Output[], index:number) => Promise<Output>
export function fingerprint(data:unknown) { return digest(JSON.stringify(data)) }

export function single(id:keyof typeof strategies):Workflow {
  if (!Object.hasOwn(strategies,id)) throw Error('Unknown strategy')
  return {schema:1,nodes:[{kind:'solve',from:[],instruction:strategies[id]}]}
}

// Backward references encode a topological order. The last node is the sole result.
export function compile(flow:Workflow|Graph) {
  if(flow.schema===2) return validateGraph(flow)
  const {nodes} = flow
  if (flow.schema !== 1 || !Array.isArray(nodes) || !nodes.length || nodes.length > 24) throw Error('Invalid workflow')
  const used = new Set<number>()
  nodes.forEach(({kind,from,instruction,when},i) => {
    if (!['specify','inspect','hypothesize','probe','repair','finalize','solve','test','select','review'].includes(kind) || !Array.isArray(from) ||
        (when!==undefined && (kind!=='review' || !['failure','evidence'].includes(when))) ||
        (instruction !== undefined && (typeof instruction !== 'string' || instruction.length > 1024)) ||
        new Set(from).size !== from.length || from.length > 4 ||
        from.some(j => !Number.isInteger(j) || j < 0 || j >= i) ||
        (kind === 'select' ? !from.length || from.some(j => nodes[j].kind !== 'test') : from.length !== Number(!['solve','specify','inspect','hypothesize'].includes(kind)))) {
      throw Error('Invalid workflow node ' + i)
    }
    from.forEach(j => used.add(j))
  })
  if (used.size !== nodes.length-1) throw Error('Unreachable node')
  return fingerprint(flow)
}

export async function executeFlow(flow:Workflow|Graph, driver:Driver, log:(step:Step)=>void = ()=>{}) {
  const hash=compile(flow)
  const graph=flow.schema===1?toGraph(flow):flow
  return executeGraph(graph,driver,log,hash)
}
