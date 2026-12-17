import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import type {AccountCall} from './account-host'

export const linked=process.env.BREEDER_ACCOUNT_PIPE==='1'
const pending=new Map<string,(err?:Error,value?:unknown)=>void>()
let listening=false
let closed=false
export function accountRequest(op:'models'|'complete',signal:AbortSignal,request?:AccountCall):Promise<unknown>{
  if(!linked) throw Error('DeepSeek Harness에서 /breeder로 관리 화면을 여세요.')
  signal.throwIfAborted()
  if(closed) return Promise.reject(Error('하네스 연결 종료'))
  if(!listening) {
    listening=true
    const reader=createInterface({input:process.stdin})
    reader.on('line',line=>{
      const {id,error,value}=JSON.parse(line)
      pending.get(id)?.(error?Error(error):undefined,value)
    })
    reader.on('close',()=>{
      closed=true
      for(const done of pending.values()) done(Error('하네스 연결 종료'))
    })
  }
  return new Promise((resolve,reject)=>{
    const id=randomUUID()
    const send=(message:object)=>process.stdout.write('BREEDER:'+JSON.stringify({id,...message})+'\n')
    const cancel=()=>{send({op:'cancel'});done(signal.reason)}
    function done(err?:Error,value?:unknown){
      pending.delete(id)
      signal.removeEventListener('abort',cancel)
      if(err) reject(err)
      else resolve(value)
    }
    pending.set(id,done)
    signal.addEventListener('abort',cancel,{once:true})
    send({op,request})
  })
}
