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
    const messages = [{role:'system',content:optimizer?'Design a coding workflow based on the failure statistics. Return JSON with prompts (1 to 4 short independent solver instructions) and review (boolean).': 'Repair solve(x) or the requested document. JS/TS files share scope. Return only a JSON object mapping all original filenames to full source strings. '+instruction},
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
    return {files,usage,model:resolved}
  }
}

export type Arm = {id:string; model:string; flow:Workflow; solve:Solve; reviewer?:Solve; cost:()=>number; adaptive?:boolean}
export async function arena(tasks:Task[],arms:Arm[],grade:Grade,repeats=2) {
  const rows:{arm:string;model:string;task:string;repeat:number;ms:number;passed:boolean;hash:string;steps:import('./workflow').Step[];cost:number}[] = []
  for (let repeat=0;repeat<repeats;repeat++) for (const task of tasks) {
    for (const arm of repeat%2?[...arms].reverse():arms) {
      const start=performance.now()
      const before=arm.cost()
      const {passed,hash,steps}=await trial(arm.flow,task,arm.solve,grade,undefined,arm.adaptive,arm.reviewer)
      rows.push({ms:performance.now()-start,arm:arm.id,model:arm.model,task:task.id,repeat,passed,hash,steps,cost:arm.cost()-before})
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
  return {rows,scores}
}
export function gap(base:number,candidate:number,frontier:number) {
  return {difference:candidate-frontier,relative:frontier?candidate/frontier:null,
    closed:frontier-base>0.001?(candidate-base)/(frontier-base):null}
}
