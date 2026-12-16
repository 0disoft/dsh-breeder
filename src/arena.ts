import { latency,interval } from './evaluation'
import { Spending } from './spending'
import { trial,type Grade,type Solve } from './workflow-run'
import type { Task,Workflow } from './workflow'

export type Model = {provider:'deepseek'|'openai'; model:string; inputPrice:number; outputPrice:number}
export function client(config:Model, spending:Spending, send=fetch,optimizer=false):Solve {
  const {provider,model} = config
  if (!['deepseek','openai'].includes(provider) || !/^[a-zA-Z0-9._-]{1,100}$/.test(model)) throw Error('Invalid provider or model')
  let resolved:string|undefined
  return async (task,instruction)=>{
    const key = process.env[provider==='deepseek'?'DEEPSEEK_API_KEY':'OPENAI_API_KEY']
    if (!key) throw Error('Missing provider key')
    const url = provider==='deepseek'?'https://api.deepseek.com/chat/completions':'https://api.openai.com/v1/chat/completions'
    const messages = [{role:'system',content:optimizer?'Design a coding workflow based on the failure statistics. Return JSON with prompts (1 to 4 short independent solver instructions) and review (boolean). Optional routes array, one per prompt, with start (solve, inspect, specify or hypothesize) and steps (up to two distinct values from review, repair, finalize). Repair only runs on a failed probe.': 'Repair solve(x) or the requested document. JS/TS files share scope. Return only a JSON object mapping all original filenames to full source strings. '+instruction},
      {role:'user',content:JSON.stringify(task)}]
    const body = JSON.stringify({model,messages,response_format:{type:'json_object'},...(provider==='deepseek'?{max_tokens:2048}:{max_completion_tokens:2048})})
    const settle = spending.reserve(Buffer.byteLength(body)+512,2048)
    const response = await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body})
    if (!response.ok) throw Error('Provider error '+response.status)
    const result = await response.json() as any
    const usage = {inputTokens:result.usage?.prompt_tokens,outputTokens:result.usage?.completion_tokens}
    settle(usage)
    if (spending.ledger.worker?.unknown && ![usage.inputTokens,usage.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Unpriced response')
    if (!result.model || (resolved && resolved!==result.model)) throw Error('Model changed')
    resolved=result.model
    let files = {}
    try { files=JSON.parse(result.choices[0].message.content) } catch {}
    return {files,usage,model:resolved,usd:(usage.inputTokens*config.inputPrice+usage.outputTokens*config.outputPrice)/1e6}
  }
}

export type Arm = {id:string; model:string; flow:Workflow; solve:Solve; reviewer?:Solve; cost:()=>number; adaptive?:boolean}
export async function arena(tasks:Task[],arms:Arm[],grade:Grade,repeats=2,parallel=1,verify?:(task:Task,files:Task['files'])=>Promise<boolean>) {
  const rows:{arm:string;model:string;task:string;repeat:number;ms:number;passed:boolean;hash:string;steps:import('./workflow').Step[];cost:number}[] = []
  for (let repeat=0;repeat<repeats;repeat++) for (const task of tasks) {
    const order=repeat%2?[...arms].reverse():arms
    if (![1,2,3,4].includes(parallel)) throw Error('Invalid concurrency')
    for (let offset=0;offset<order.length;offset+=parallel) {
      const batch=await Promise.allSettled(order.slice(offset,offset+parallel).map(async arm=>{
      const start=performance.now()

      const {passed:local,artifact,hash,steps}=await trial(arm.flow,task,arm.solve,grade,undefined,arm.adaptive,arm.reviewer)
      const passed=local && (!verify || await verify(task,artifact))
      return {ms:performance.now()-start,arm:arm.id,model:arm.model,task:task.id,repeat,passed,hash,steps,cost:steps.reduce((sum,s)=>sum+(s.usd??0),0)}
      }))
      for (const entry of batch) {
        if (entry.status==='rejected') throw entry.reason
        rows.push(entry.value)
      }
    }
  }
  const scores = arms.map(({id})=>{
    const subset=rows.filter(row=>row.arm===id)
    const wins=subset.filter(row=>row.passed).length
    const control=rows.filter(row=>row.arm===arms[0].id && row.passed)
    const lost=control.filter(r=>subset.some(v=>r.task===v.task && r.repeat===v.repeat && !v.passed))
    const stable=tasks.filter(t=>subset.filter(row=>row.task===t.id).every(row=>row.passed)).length
    const usage=subset.flatMap(r=>r.steps.flatMap(s=>s.usage?[s.usage]:[]))
    const tokens=usage.reduce((sum,v)=>sum+v.inputTokens+v.outputTokens,0)
    return {id,rate:wins/subset.length,passAll:stable/tasks.length,stable95:interval(stable,tasks.length),
      latency:latency(subset.map(r=>r.ms)),regression:control.length?lost.length/control.length:null,
      tokensPerPass:wins && usage.length?tokens/wins:null,perSuccess:wins?subset.reduce((sum,r)=>sum+r.cost,0)/wins:null}
  })
  const budgets=arms.map(arm=>{
    const trials=rows.filter(row=>row.arm===arm.id)
    return {trials,cost:trials.reduce((a,r)=>a+r.cost,0),ms:trials.reduce((a,r)=>a+r.ms,0),
      calls:trials.reduce((a,r)=>a+r.steps.filter(s=>s.usage).length,0)}
  })
  const matched=(metric:'cost'|'ms'|'calls')=>{
    const cap=Math.min(...budgets.map(b=>b[metric]))
    return {cap,wins:budgets.map(({trials})=>{
      let spent=0,wins=0
      for (const row of trials) {
        spent+=metric==='calls'?row.steps.filter(s=>s.usage).length:row[metric]
        if (spent>cap) break
        wins+=Number(row.passed)
      }
      return wins
    })}
  }
  return {rows,scores,matched:{cost:matched('cost'),ms:matched('ms'),calls:matched('calls')}}
}
export function gap(base:number,candidate:number,frontier:number) {
  return {difference:candidate-frontier,relative:frontier?candidate/frontier:null,
    closed:frontier-base>0.001?(candidate-base)/(frontier-base):null}
}
