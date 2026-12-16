import { existsSync,readFileSync,writeFileSync,renameSync } from 'node:fs'
import { fingerprint,type Output } from '../src/workflow'
import type {Solve} from '../src/workflow-run'
import type {Spending} from '../src/spending'

type Saved={signature:string;calls:Record<string,{output:Output;hash:string}|null>}
export function recovery(path:string,signature:string) {
  const state:Saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{signature,calls:{}}
  if (state.signature!==signature || Object.values(state.calls).some(c=>!c||fingerprint(c.output)!==c.hash)) throw Error('Changed plan, corrupt output or uncertain charge')
  function save(){
    writeFileSync(path+'.tmp',JSON.stringify(state),{mode:0o600})
    renameSync(path+'.tmp',path)
  }
  return (role:string,solve:Solve,spend:Spending):Solve=>{
    const counts=new Map<string,number>()
    return async (task,instruction,index)=>{
      const key=fingerprint([role,task,instruction,index])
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
      const output=await solve(task,instruction,index)
      if (!output.usage) throw Error('Missing usage')
      state.calls[id]={output,hash:fingerprint(output)}
      save()
      return output
    }
  }
}
