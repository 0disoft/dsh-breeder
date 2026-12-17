import {AsyncLocalStorage} from 'node:async_hooks'
import {budgets,ReservationDenied} from '../src/trial-budget'
import {createHmac,randomBytes} from 'node:crypto'
import {join,dirname} from 'node:path'
import { existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs'
import { fingerprint,type Output } from '../src/workflow'
import type {Solve} from '../src/workflow-run'
import type {Spending} from '../src/spending'

export const trialScope=new AsyncLocalStorage<string>()

type Saved={schema:3;signature:string;calls:Record<string,{role:string;output:Output;hash:string;elapsed:number}|null>}
export function recovery(path:string,signature:string) {
  const keyFile=join(dirname(path),'recovery.key')
  if (!existsSync(keyFile)) writeFileSync(keyFile,randomBytes(32),{mode:0o600,flag:'wx'})
  const key=readFileSync(keyFile)
  const sign=(value:Saved)=>createHmac('sha256',key).update(JSON.stringify([path,value])).digest('hex')
  const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):undefined
  if (saved && (!saved.state || saved.mac!==sign(saved.state))) throw Error('Invalid checkpoint signature')
  const state:Saved=saved?.state??{schema:3,signature,calls:{}}
  if (state.schema!==3 || state.signature!==signature || Object.values(state.calls).some(c=>!c||fingerprint(c.output)!==c.hash)) throw Error('Changed plan, corrupt output or uncertain charge')
  function save(){
    writeFileSync(path+'.tmp',JSON.stringify({state,mac:sign(state)}),{mode:0o600})
    renameSync(path+'.tmp',path)
  }
  return (role:string,solve:Solve,spend:Spending):Solve=>{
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
      state.calls[id]=null
      save()
      let output:Output
      try {
        output=await solve(task,instruction,index,partial)
      }catch(error){
        if(error instanceof ReservationDenied){
          delete state.calls[id]
          save()
        }
        throw error
      }
      if (!output.usage) throw Error('Missing usage')
      state.calls[id]={role,elapsed:budget?performance.now()-budget.start:0,output,hash:fingerprint(output)}
      save()
      return output
    }
  }
}
