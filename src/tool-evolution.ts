import type {ToolEvent} from './graders'
import type {ToolMetrics} from './tool-metrics'

const instructions = {
  batch: 'Use inspect for independent reads and the initial test in a single round trip.',
  reuse: 'Reuse file contents already read until that file changes. Never repeat a test on unchanged files.',
  focus: 'Use the failing example to narrow the edit. Write each changed file once and finish when verified.',
}
type Gene = keyof typeof instructions
export type ToolPolicy = {genes:Gene[]; instruction:string; batch:boolean}

export function toolPolicy(genes:Gene[]):ToolPolicy {
  return {genes,instruction:genes.map(key=>instructions[key]).join(' '),batch:genes.includes('batch')}
}

export type Observation = {
  task:string; passed:boolean; reproduced:boolean; verified:boolean; events:ToolEvent[]
  toolMetrics?:ToolMetrics; requests:number; elapsedMs:number; tokens:number|null
}

export function measure(row:Observation, files:string[]) {
  const first = row.events.findIndex(event=>event.op==='write')
  const reads = new Set<string>()
  let redundantReads = 0
  for (const event of row.events) {
    if (!event.file) continue
    if (event.op==='write') reads.delete(event.file)
    if (event.op==='read') {
      if (reads.has(event.file)) redundantReads++
      reads.add(event.file)
    }
  }
  const inspected = files.every(file=>row.events.slice(0,first).some(e=>e.op==='read' && e.file===file))
  const tools = row.toolMetrics?.tools ?? []
  return {
    task:row.task, passed:row.passed, reproduced:row.reproduced, verified:row.verified, inspected,
    complete:row.passed && first>=0 && row.reproduced && row.verified && inspected &&
      tools.length>0 && tools.every(t=>!t.errors && !t.incomplete && t.calls===t.timed),
    requests:row.requests, tokens:row.tokens, elapsedMs:row.elapsedMs, redundantReads,
    actions:tools.reduce((sum,t)=>sum+t.calls,0), operations:row.events.length,
    toolMs:row.toolMetrics?.elapsedMs, tools,
  }
}

type Sample = ReturnType<typeof measure>
export function totals(rows:Sample[]) {
  const sum = (field:'requests'|'elapsedMs'|'actions'|'operations'|'redundantReads') =>
    rows.reduce((s,r)=>s+r[field],0)
  return {
    complete:rows.filter(r=>r.complete).length, trials:rows.length,
    requests:sum('requests'), elapsedMs:sum('elapsedMs'), actions:sum('actions'),
    operations:sum('operations'), redundantReads:sum('redundantReads'),
    tokens:rows.every(r=>r.tokens!=null && Number.isSafeInteger(r.tokens) && r.tokens>0)
      ? rows.reduce((s,r)=>s+r.tokens!,0) : null,
  }
}

export function qualifies(control:Sample[],candidate:Sample[],live:boolean) {
  if (!live || !control.length || control.length!==candidate.length ||
      control.some((row,i)=>row.task!==candidate[i].task || !row.complete || !candidate[i].complete)) return false
  const a=totals(control), b=totals(candidate)
  return a.tokens!==null && b.tokens!==null && b.tokens<=a.tokens && b.elapsedMs<=a.elapsedMs &&
    b.operations<=a.operations && b.redundantReads<=a.redundantReads && b.requests<a.requests
}

type Run = (policy:ToolPolicy, task:string)=>Promise<Sample>
export async function evolveTools(discovery:string[],holdout:string[],live:boolean,run:Run) {
  const all=[...discovery,...holdout]
  if (!discovery.length || holdout.length<5 || new Set(all).size!==all.length) throw Error('Expected independent tasks')
  const genes = Object.keys(instructions) as Gene[]
  const baseline=toolPolicy([])
  async function evaluate(policy:ToolPolicy) {
    const rows:Sample[]=[]
    for (const task of discovery) rows.push(await run(policy,task))
    return {policy,rows,score:totals(rows)}
  }
  type Arm = Awaited<ReturnType<typeof evaluate>>
  function rank(a:Arm,b:Arm) {
    return b.score.complete-a.score.complete || a.score.requests-b.score.requests ||
      a.score.redundantReads-b.score.redundantReads ||
      (a.score.tokens??Infinity)-(b.score.tokens??Infinity) || a.policy.genes.length-b.policy.genes.length
  }
  const parents:Arm[]=[]
  for (const gene of genes) parents.push(await evaluate(toolPolicy([gene])))
  const parent=parents.slice().sort(rank)[0].policy
  const children:Arm[]=[]
  for (const gene of genes) {
    if (!parent.genes.includes(gene)) children.push(await evaluate(toolPolicy([...parent.genes,gene])))
  }
  const finalist=[...parents,...children].sort(rank)[0].policy
  const control:Sample[]=[], candidate:Sample[]=[]
  for (const task of holdout) {
    for (const order of [[baseline,finalist],[finalist,baseline]]) {
      for (const policy of order) (policy===baseline?control:candidate).push(await run(policy,task))
    }
  }
  return {parents,children,finalist,control,candidate,baseline:totals(control),selected:totals(candidate),
    recommended:qualifies(control,candidate,live),offline:!live}
}
