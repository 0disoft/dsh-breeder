import {flashRoute,verifyFlash} from './flash-model'
import {randomUUID} from 'node:crypto'
import {accountRequest} from './account-client'
import {ModelChange} from './model-version'
import {budgets as activeBudget,TrialBudget,Exhausted,type Caps} from './trial-budget'
import {compile,type Step} from './workflow'
import { latency,interval } from './evaluation'
import { Spending } from './spending'
import { trial,type Grade,type Solve } from './workflow-run'
import type { Task,Workflow } from './workflow'

export type Model = {provider:'deepseek'|'openai'|'deepseek-account'; model:string; inputPrice:number; outputPrice:number}
export function client(config:Model, spending:Spending, send=fetch,optimizer:boolean|'probes'=false,hard=false,journal?:(event:object)=>void):Solve {
  const {provider,model} = config
  const account=provider==='deepseek-account'
  let resolved:string|undefined
  return async (task,instruction,_index,partial)=>{
    if ((!account && provider !== 'deepseek') || !flashRoute(model)) throw new ModelChange('DeepSeek V4.1 Flash 1214 only')
    const key = process.env.DEEPSEEK_API_KEY
    if (!account) {
      if (!key) throw Error('Missing provider key')
      await verifyFlash(model,key,send,AbortSignal.timeout(Math.max(1,Math.ceil(Math.min(10000,activeBudget.getStore()?.remaining() ?? Infinity)))))
    }
    const url = 'https://api.deepseek.com/chat/completions'
    const messages = [{role:'system',content:optimizer?'Design a coding workflow based on the failure statistics. Return JSON with prompts (1 to 4 short independent solver instructions) and review (boolean). Optional routes array, one per prompt, with start (solve, inspect, specify or hypothesize) and steps (up to two distinct values from review, repair, finalize). Repair only runs on a failed probe. Routes with review may set when to failure (failed public example) or evidence (also check additional signals).': 'Repair solve(x) or the requested document. JS/TS files share scope. Return only a JSON object mapping all original filenames to full source strings. '+instruction},
      {role:'user',content:JSON.stringify(task)}]
    if(optimizer==='probes') messages[0].content=instruction
    if(partial) messages[0].content='Review the supplied files in shared scope. Return only a JSON object mapping changed original filenames to complete replacement source strings. Omit unchanged files. If no changes are needed return {}. '+instruction
    if(hard && partial) messages[0].content+=' Keep rule and solve in their respective files. No modules.'
    if(hard && !partial && optimizer!=='probes') messages[0].content+=optimizer?' Prefer one concise prompt and at most one review stage. No tools.':
      ' Return JSON with exactly keys rule.js and solution.js, both complete JS strings, no modules. Keep functions in their own files.'
    const body = JSON.stringify({model,messages,...(hard && provider==='deepseek'?{thinking:{type:'disabled'}}:{}),response_format:{type:'json_object'},max_tokens:2048})
    const budget=activeBudget.getStore()
    const charge=budget?.reserve(Buffer.byteLength(body)+512,2048,config)
    const settle = spending.reserve(Buffer.byteLength(body)+512,2048,hard && optimizer?'optimizer':'worker')
    const callId=randomUUID()
    journal?.({callId,index:_index,model,status:'reserved',input:Buffer.byteLength(body)+512,output:2048})
    const remaining=budget?.remaining()??Infinity
    const signal=AbortSignal.timeout(Math.max(1,Math.ceil(Math.min(60000,remaining))))
    const request=account
      ? accountRequest('complete',signal,{model,system:messages[0].content,user:messages[1].content})
      : send(url,{method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body})
      .then(response=>{
        if (!response.ok) throw Error('Provider error '+response.status)
        return response.json()
      })
    const result = await request.catch(error=>{
        if (remaining<=60000 && signal.aborted &&
            (error===signal.reason || error?.name==='AbortError' || error?.name==='TimeoutError')) throw new Exhausted()
        throw error
      }) as any
    const usage = {inputTokens:result.usage?.prompt_tokens,outputTokens:result.usage?.completion_tokens}
    settle(usage)
    if ((hard || spending.ledger.worker?.unknown) && ![usage.inputTokens,usage.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Unpriced response')
    journal?.({callId,index:_index,status:'settled',model:result.model,usage})
    charge?.(usage.inputTokens,usage.outputTokens)
    if (!flashRoute(result.model) || (resolved && resolved!==result.model)) throw new ModelChange('응답 모델 변경')
    resolved=result.model
    let invalidPatch=false
    let files:Record<string,string> = {}
    try { files=JSON.parse(result.choices[0].message.content) } catch { invalidPatch=!!partial }
    return {callId,files,...(invalidPatch?{invalidPatch}:{}),usage,model:resolved,usd:account?undefined:(usage.inputTokens*config.inputPrice+usage.outputTokens*config.outputPrice)/1e6}
  }
}

export type Arm = {hard?:boolean;id:string; model:string; flow:Workflow|import('./graph').Graph; solve:Solve; reviewer?:Solve; cost:()=>number; adaptive?:boolean}
export async function arena(tasks:Task[],arms:Arm[],grade:Grade,repeats=2,parallel=1,verify?:(task:Task,files:Task['files'])=>Promise<boolean>,caps?:Caps,progress?:(task:string,arm:string)=>void) {
  const rows:{exhausted:boolean;arm:string;model:string;task:string;repeat:number;ms:number;passed:boolean;hash:string;steps:import('./workflow').Step[];cost:number}[] = []
  for (let repeat=0;repeat<repeats;repeat++) for (const task of tasks) {
    const order=repeat%2?[...arms].reverse():arms
    if (![1,2,3,4].includes(parallel)) throw Error('Invalid concurrency')
    for (let offset=0;offset<order.length;offset+=parallel) {
      const batch=await Promise.allSettled(order.slice(offset,offset+parallel).map(async arm=>{
      progress?.(task.id,arm.id)
      const start=performance.now()
      const budget=caps?new TrialBudget(caps,JSON.stringify([task.id,arm.id,repeat])):undefined
      const trace:Step[]=[]
      const execute=async()=>{

      const {passed:local,artifact,hash,steps}=await trial(arm.flow,task,arm.solve,grade,s=>trace.push(s),arm.adaptive,arm.reviewer,arm.hard)
      const passed=local && (!verify || await verify(task,artifact))
      return {passed,hash,steps}
      }
      let result
      let exhausted=false
      try {
        result=await (budget?activeBudget.run(budget,execute):execute())
        exhausted=!!budget && (budget.remaining()<=0 || budget.usd>(caps?.usd??Infinity) || budget.tokens>(caps?.tokens??Infinity))
      } catch(error) {
        if(!(error instanceof Exhausted)) throw error
        exhausted=true
        result={passed:false,hash:compile(arm.flow),steps:trace}
      }
      return {...result,exhausted,passed:!exhausted&&result.passed,ms:performance.now()-(budget?.start??start),arm:arm.id,model:arm.model,task:task.id,repeat,cost:result.steps.reduce((sum,s)=>sum+(s.usd??0),0)}
      }))
      for (const entry of batch) {
        if (entry.status==='rejected') throw entry.reason
        rows.push(entry.value)
      }
    }
  }
  const byArm=new Map(arms.map(({id})=>[id,{
    trials: new Array<typeof rows[number]>(),
    winsByTask:new Map<string,number>(),
    failedRepeats:new Map<string,Set<number>>()
  }]))
  for(const row of rows) {
    const group=byArm.get(row.arm)!
    group.trials.push(row)
    if(row.passed) {
      group.winsByTask.set(row.task,(group.winsByTask.get(row.task)??0)+1)
    } else {
      let failed=group.failedRepeats.get(row.task)
      if(!failed) {
        failed=new Set()
        group.failedRepeats.set(row.task,failed)
      }
      failed.add(row.repeat)
    }
  }
  const control=rows.filter(row=>row.arm===arms[0].id && row.passed)
  const scores = arms.map(({id})=>{
    const {trials:subset,failedRepeats}=byArm.get(id)!
    const wins=subset.filter(row=>row.passed).length
    const lost=control.filter(r=>failedRepeats.get(r.task)?.has(r.repeat))
    const stable=tasks.filter(t=>!failedRepeats.has(t.id)).length
    const usage=subset.flatMap(r=>r.steps.flatMap(s=>s.usage?[s.usage]:[]))
    const tokens=usage.reduce((sum,v)=>sum+v.inputTokens+v.outputTokens,0)
    return {id,exhausted:subset.filter(r=>r.exhausted).length,rate:wins/subset.length,passAll:stable/tasks.length,stable95:interval(stable,tasks.length),
      latency:latency(subset.map(r=>r.ms)),regression:control.length?lost.length/control.length:null,
      tokensPerPass:wins && usage.length?tokens/wins:null,perSuccess:wins?subset.reduce((sum,r)=>sum+r.cost,0)/wins:null}
  })
  const budgets=arms.map(arm=>{
    const {trials}=byArm.get(arm.id)!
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
  const paired=arms.map(({id})=>({id,...equivalence(tasks.map(t=>{
    const wins=(arm:string)=>byArm.get(arm)!.winsByTask.get(t.id)??0
    return (wins(id)-wins(arms[0].id))/repeats
  }))}))
  return {rows,scores,paired,matched:{cost:matched('cost'),ms:matched('ms'),calls:matched('calls')}}
}
export function gap(base:number,candidate:number,frontier:number) {
  return {difference:candidate-frontier,relative:frontier?candidate/frontier:null,
    closed:frontier-base>0.001?(candidate-base)/(frontier-base):null}
}

// Paired differences in [-1,1]. One observation per independent task.
export function equivalence(deltas:number[],margin=0.05) {
  if(!deltas.length || !(margin>0 && margin<=1) || deltas.some(x=>!(Math.abs(x)<=1))) throw Error('Invalid paired sample')
  const mean=deltas.reduce((a,b)=>a+b,0)/deltas.length
  const radius=Math.sqrt(2*Math.log(40)/deltas.length)
  return {mean,margin,ci95:[Math.max(-1,mean-radius),Math.min(1,mean+radius)],
    equivalent:Math.abs(mean)+radius<margin,requiredAtZero:Math.floor(2*Math.log(40)/margin**2)+1}
}
