import { digest } from './project-state'
import { strategies } from './strategy'
import type { codeTasks } from './code-tasks'
import type { Usage } from './index'

export type Task = typeof codeTasks[number] & {publicProbes?:import('./graders').Check[]}
export type Files = Task['files']
export type ReviewCondition='failure'|'evidence'
export type Node = {when?:ReviewCondition; kind:'specify'|'inspect'|'hypothesize'|'probe'|'repair'|'finalize'|'solve'|'review'|'test'|'select'; from:number[]; instruction?:string}
export type Workflow = {schema:1; nodes:Node[]}
export type Step = {index:number; kind:Node['kind']; hash:string; ms:number; usd?:number; model?:string; usage?:Usage; pass?:boolean; cached?:boolean}
export type Output = {files:Files; invalidPatch?:boolean; pass?:boolean; usd?:number; model?:string; usage?:Usage; cached?:boolean}
export type Driver = (node:Node, inputs:Output[], index:number) => Promise<Output>
export function fingerprint(data:unknown) { return digest(JSON.stringify(data)) }

export function single(id:keyof typeof strategies):Workflow {
  if (!Object.hasOwn(strategies,id)) throw Error('Unknown strategy')
  return {schema:1,nodes:[{kind:'solve',from:[],instruction:strategies[id]}]}
}

// Backward references encode a topological order. The last node is the sole result.
export function compile(flow:Workflow) {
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

export async function executeFlow(flow:Workflow, driver:Driver, log:(step:Step)=>void = ()=>{}) {
  const hash = compile(flow)
  const steps:Step[] = []
  const pending = new Map<number,Promise<Output>>()
  function visit(index:number):Promise<Output> {
    const old = pending.get(index)
    if (old) return old
    const node = flow.nodes[index]
    const work = Promise.allSettled(node.from.map(visit)).then(async results => {
      const values=results.map(r=>{if(r.status==='rejected') throw r.reason;return r.value})
      const start = performance.now()
      const out = await driver(node,structuredClone(values),index)
      const step = {index,kind:node.kind,hash:fingerprint(out.files),ms:performance.now()-start,
        usd:out.usd,model:out.model,usage:out.usage,pass:out.pass,cached:out.cached}
      steps[index] = step
      log(step)
      return out
    })
    pending.set(index,work)
    return work
  }
  const output = await visit(flow.nodes.length-1)
  return {hash,steps,output}
}
