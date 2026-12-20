import {createHash} from 'node:crypto'

function counters(name:string) {
  return {name,calls:0,repeated:0,errors:0,incomplete:0,timed:0,totalMs:0,maxMs:0}
}
type Counter = ReturnType<typeof counters>
export type ToolMetrics = {elapsedMs:number; tools:Counter[]}

function canonical(value:unknown):unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value==='object') return Object.fromEntries(
    Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)]))
  return value
}

export class ToolTrace {
  private readonly calls = new Map<string,{row:Counter;start?:number;done:boolean}>()
  private readonly seen = new Set<string>()
  private readonly groups = new Map<string,Counter>()
  private readonly intervals: [number,number][] = []

  start(id:string|undefined,name:string|undefined,args:string|undefined,time?:number) {
    if (!id || !name || this.calls.has(id)) return
    const label = /^[a-zA-Z0-9_.:/-]{1,128}$/.test(name) ? name : 'other'
    const row = this.groups.get(label) ?? counters(label)
    this.groups.set(label,row)
    this.calls.set(id,{row,start:time,done:false})
    row.calls++
    row.incomplete++
    if (typeof args !== 'string') return
    let normalized = args
    try { normalized = JSON.stringify(canonical(JSON.parse(args))) } catch { /* Compare raw text for non-JSON calls. */ }
    const key = createHash('sha256').update(name).update('\0').update(normalized).digest('hex')
    if (this.seen.has(key)) row.repeated++
    this.seen.add(key)
  }

  finish(id:string|undefined,failed:boolean,time?:number) {
    const call = id && this.calls.get(id)
    if (!call) return true // Older hosts may send only a result.
    if (call.done) return false
    call.done = true
    const {row,start} = call
    row.incomplete--
    if (failed) row.errors++
    if (typeof start==='number' && typeof time==='number' && Number.isFinite(time-start) && time>=start) {
      row.timed++
      row.totalMs += time-start
      row.maxMs = Math.max(row.maxMs,time-start)
      this.intervals.push([start,time])
    }
    return true
  }

  snapshot():ToolMetrics|undefined {
    if (!this.groups.size) return
    let elapsedMs = 0, end = -Infinity
    for (const [a,b] of this.intervals.sort((x,y)=>x[0]-y[0])) {
      elapsedMs += Math.max(0,b-Math.max(end,a))
      end = Math.max(end,b)
    }
    return {elapsedMs,tools:[...this.groups.values()]}
  }
}

export function summarizeTools(rows:readonly {toolMetrics?:ToolMetrics}[]) {
  const groups = new Map<string,Counter>()
  let elapsedMs = 0
  for (const {toolMetrics} of rows) {
    if (!toolMetrics) continue
    elapsedMs += toolMetrics.elapsedMs
    for (const sample of toolMetrics.tools) {
      const row = groups.get(sample.name) ?? counters(sample.name)
      for (const key of ['calls','repeated','errors','incomplete','timed','totalMs'] as const) row[key]+=sample[key]
      row.maxMs = Math.max(row.maxMs,sample.maxMs)
      groups.set(row.name,row)
    }
  }
  return {elapsedMs,tools:[...groups.values()].sort((a,b)=>b.totalMs-a.totalMs)}
}
