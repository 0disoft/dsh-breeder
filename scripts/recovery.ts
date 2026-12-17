import {AsyncLocalStorage} from 'node:async_hooks'
import {budgets,ReservationDenied} from '../src/trial-budget'
import {createHmac,randomBytes} from 'node:crypto'
import {join,dirname} from 'node:path'
import { appendFileSync,openSync,closeSync,fsyncSync,existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs'
import { fingerprint,type Output } from '../src/workflow'
import type {Solve} from '../src/workflow-run'
import type {Spending} from '../src/spending'

export const trialScope=new AsyncLocalStorage<string>()

type Call={role:string;output:Output;hash:string;elapsed:number}
export type ResumePlan={model:string;account:boolean;policy?:string;generations:number;requests:number;cost?:number}
type Saved={schema:3;signature:string;calls:Record<string,Call|null>;rows?:Record<string,unknown>;plan?:ResumePlan}
type Change={kind:'call';id:string;value:Call|null}|{kind:'cancel';id:string}|{kind:'row';id:string;value:unknown}

function journal(path:string,signature?:string,plan?:ResumePlan){
  const keyFile=join(dirname(path),'recovery.key')
  const existing=existsSync(path)
  if(!existing&&!signature) throw Error('No pending run')
  if(!existing&&!existsSync(keyFile)) writeFileSync(keyFile,randomBytes(32),{mode:0o600,flag:'wx'})
  const key=readFileSync(keyFile)
  const sign=(value:unknown)=>createHmac('sha256',key).update(JSON.stringify([path,value])).digest('hex')
  const lines=existing?readFileSync(path,'utf8').trimEnd().split('\n'):[]
  const saved=existing?JSON.parse(lines[0]):undefined
  if(existing && (!saved?.state || saved.mac!==sign(saved.state))) throw Error('Invalid checkpoint signature')
  const state:Saved=saved?.state??{schema:3,signature,plan,calls:{},rows:{}}
  const legacy=!state.rows
  const rows=state.rows??={}
  let previous=sign(state)
  function apply(change:Change){
    if(change.kind==='row') rows[change.id]=change.value
    else if(change.kind==='cancel') delete state.calls[change.id]
    else state.calls[change.id]=change.value
  }
  let count=0
  for(const line of lines.slice(1)){
    const {change,mac}=JSON.parse(line)
    if(mac!==sign([previous,change])) throw Error('Invalid checkpoint signature')
    apply(change)
    previous=mac
    count++
  }
  if(state.schema!==3 || (signature && signature!==state.signature) ||
    Object.values(state.calls).some(c=>!c||fingerprint(c.output)!==c.hash)) throw Error('Changed plan, corrupt output or uncertain charge')
  function compact(){
    previous=sign(state)
    writeFileSync(path+'.tmp',JSON.stringify({state,mac:previous})+'\n',{mode:0o600})
    renameSync(path+'.tmp',path)
    count=0
  }
  if(!existing||(legacy&&signature)) compact()
  function append(change:Change){
    const mac=sign([previous,change])
    const fd=openSync(path,'a')
    try {
      appendFileSync(fd,JSON.stringify({change,mac})+'\n')
      fsyncSync(fd)
    } finally {closeSync(fd)}
    previous=mac
    apply(change)
    if(++count>=256) compact()
  }
  return {state,rows,append}
}

export function resumeInfo(path:string){
  const {state,rows}=journal(path)
  if(!state.plan) throw Error('이전 버전의 기록에는 복원할 설정이 없어요.')
  const calls=Object.values(state.calls)
  const spent=calls.reduce((sum,entry)=>sum+(entry?.output.usd??0),0)
  return {...state.plan,completed:Object.keys(rows).length,remaining:state.plan.requests-calls.length,
    remainingUsd:state.plan.cost===undefined?null:Math.max(0,state.plan.cost-spent)}
}

export function recovery(path:string,signature:string,plan?:ResumePlan) {
  const {state,rows,append}=journal(path,signature,plan)
  function connect(role:string,solve:Solve,spend:Spending):Solve{
    for(const entry of Object.values(state.calls)){
      if(entry?.role!==role) continue
      const usage=entry.output.usage
      if(!usage) throw Error('Missing saved usage')
      spend.reserve(usage.inputTokens,usage.outputTokens)(usage)
    }
    const counts=new Map<string,number>()
    return async (task,instruction,index,partial)=>{
      const budget=budgets.getStore()
      const key=fingerprint([trialScope.getStore()??budget?.scope,role,task,instruction,index,!!partial])
      const count=counts.get(key)??0
      counts.set(key,count+1)
      const id=key+':'+count
      const saved=state.calls[id]
      if (saved) {
        const usage=saved.output.usage!
        budget?.restore(usage.inputTokens+usage.outputTokens,saved.output.usd??0,saved.elapsed)
        return {...saved.output,cached:true}
      }
      append({kind:'call',id,value:null})
      let output:Output
      try {
        output=await solve(task,instruction,index,partial)
      }catch(error){
        if(error instanceof ReservationDenied){
          append({kind:'cancel',id})
        }
        throw error
      }
      if (!output.usage) throw Error('Missing usage')
      append({kind:'call',id,value:{role,elapsed:budget?performance.now()-budget.start:0,output:structuredClone(output),hash:fingerprint(output)}})
      return output
    }
  }
  async function complete<T>(id:string,run:()=>Promise<T>):Promise<T>{
    if(Object.hasOwn(rows,id)) return rows[id] as T
    const value=await trialScope.run(id,run)
    append({kind:'row',id,value})
    return value
  }
  return Object.assign(connect,{complete})
}
