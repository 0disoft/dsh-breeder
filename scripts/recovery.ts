import {createHmac,randomBytes} from 'node:crypto'
import {join,dirname} from 'node:path'
import { existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs'
import { fingerprint,type Output } from '../src/workflow'
import type {Solve} from '../src/workflow-run'
import type {Spending} from '../src/spending'

type Saved={signature:string;calls:Record<string,{output:Output;hash:string}|null>}
export function recovery(path:string,signature:string) {
  const keyFile=join(dirname(path),'recovery.key')
  if (!existsSync(keyFile)) writeFileSync(keyFile,randomBytes(32),{mode:0o600,flag:'wx'})
  const key=readFileSync(keyFile)
  const sign=(value:Saved)=>createHmac('sha256',key).update(JSON.stringify([path,value])).digest('hex')
  const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):undefined
  if (saved && (!saved.state || saved.mac!==sign(saved.state))) throw Error('Invalid checkpoint signature')
  const state:Saved=saved?.state??{signature,calls:{}}
  if (state.signature!==signature || Object.values(state.calls).some(c=>!c||fingerprint(c.output)!==c.hash)) throw Error('Changed plan, corrupt output or uncertain charge')
  function save(){
    writeFileSync(path+'.tmp',JSON.stringify({state,mac:sign(state)}),{mode:0o600})
    renameSync(path+'.tmp',path)
  }
  return (role:string,solve:Solve,spend:Spending):Solve=>{
    const counts=new Map<string,number>()
    return async (task,instruction,index,partial)=>{
      const key=fingerprint([role,task,instruction,index,!!partial])
      const count=counts.get(key)??0
      counts.set(key,count+1)
      const id=key+':'+count
      const saved=state.calls[id]
      if (saved) {
        const usage=saved.output.usage!
        spend.reserve(usage.inputTokens,usage.outputTokens)(usage)
        return {...saved.output,cached:true}
      }
      state.calls[id]=null
      save()
      const output=await solve(task,instruction,index,partial)
      if (!output.usage) throw Error('Missing usage')
      state.calls[id]={output,hash:fingerprint(output)}
      save()
      return output
    }
  }
}
