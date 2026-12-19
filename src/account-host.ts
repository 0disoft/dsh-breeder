import {verifiedFlash,type CatalogModel} from './flash-model'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import type {ChildProcess} from 'node:child_process'

type Chunk={type:string;text?:string;reason?:{kind:string};usage?:{
  inputTokens:number; outputTokens:number; cacheReadTokens?:number; cacheWriteTokens?:number
}}
export type HarnessLlm={
  listModels(provider:string):Promise<CatalogModel[]>
  prepareCall(config:{provider:string;model:string;maxTokens:number},signal:AbortSignal):Promise<{
    config:{provider:string;model:string}
    stream(options:object):AsyncIterable<Chunk>
  }>
}
const provider='deepseek-account'
// Harness listModels has no signal parameter. Stop waiting even if the host never replies.
export async function accountModels(llm: HarnessLlm, signal: AbortSignal) {
  signal.throwIfAborted()
  let onAbort: (() => void) | undefined
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const models = await Promise.race([llm.listModels(provider), cancelled])
    signal.throwIfAborted()
    return models.filter(verifiedFlash)
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export type AccountCall={model:string;system:string;user:string}
export async function accountCompletion(llm:HarnessLlm,sessionId:string,request:AccountCall,signal:AbortSignal) {
  const {model,system,user}=request
  if(!model || typeof system!=='string'||typeof user!=='string') throw Error('Invalid request')
  if (!(await accountModels(llm,signal)).some(row=>row.id===model)) throw Error('DeepSeek V4.1 Flash 1214 only')
  const call=await llm.prepareCall({provider,model,maxTokens:2048},signal)
  if(call.config.provider!==provider || call.config.model!==model) throw Error('Unexpected route')
  const messages=[{id:randomUUID(),role:'user',source:{kind:'dsh-breeder'},content:[{type:'text',text:user}]}]
  let text='',finished=false,usage:Chunk['usage']
  for await(const event of call.stream({...call.config,messages,system,sessionId,purpose:'dsh-breeder',signal})) {
    signal.throwIfAborted()
    if(event.type==='text-delta') text+=event.text??''
    if(event.type==='usage') usage=event.usage
    if(event.type==='finish') finished=event.reason?.kind==='stop'
    if(event.type==='error'||text.length>131072) throw Error('Invalid stream')
  }
  signal.throwIfAborted()
  if(!finished||!usage||!text.trim()) throw Error('Incomplete response')
  const input=usage.inputTokens+(usage.cacheReadTokens??0)+(usage.cacheWriteTokens??0)
  if(![input,usage.outputTokens].every(v=>Number.isSafeInteger(v)&&v>=0)) throw Error('Invalid usage')
  return {model,usage:{prompt_tokens:input,completion_tokens:usage.outputTokens},
    choices:[{message:{content:text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1')}}]}
}

// Only the manager child has the two pipe endpoints. No credentials cross this boundary.
export function attachAccount(child:ChildProcess,llm:HarnessLlm,sessionId:string) {
  const pending=new Map<string,AbortController>()
  const reader=createInterface({input:child.stdout!})
  const close=()=>{for(const controller of pending.values()) controller.abort();reader.close()}
  child.once('exit',close)
  child.stdin!.on('error',close)
  reader.on('line',async line=>{
    if(!line.startsWith('BREEDER:')) return
    let message
    try {message=JSON.parse(line.slice(8))} catch {return}
    const {id,op}=message
    if(op==='cancel'){pending.get(id)?.abort();return}
    const controller=new AbortController()
    pending.set(id,controller)
    const reply=(data:object)=>{
      if(child.stdin?.writable) child.stdin.write(JSON.stringify({id,...data})+'\n')
    }
    try {
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(61000)])
      if(op==='models') {
        const models=await accountModels(llm,signal)
        reply({value:models.map(m=>m.id)})
      } else if(op==='complete') reply({value:await accountCompletion(llm,sessionId,message.request,signal)})
    } catch {
      reply({error:'DeepSeek 계정 요청 실패 · 로그인, 모델 사용 권한, 잔여 사용량을 확인하세요.'})
    } finally {pending.delete(id)}
  })
}
