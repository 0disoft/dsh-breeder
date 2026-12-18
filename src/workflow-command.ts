import {attachAccount,type HarnessLlm} from './account-host'
import type { comparisonHistory } from './review-history'
import { reviewCommands } from './chat-review'
import { classify } from './turns'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

type Invocation = {signal?:AbortSignal;rawInput:string;agent:{session:{id?:string;header?:{cwd?:string}}}}
type Result = {kind:'success'|'error';text:string}
export type Commands = {register(command:{
  name:string;definitionId:string;description:string;input:{hint:string};recordInput:boolean
  handler(input:Invocation):Promise<Result>
}):void}

const base=join(dirname(fileURLToPath(import.meta.url)),'..')
export function registerWorkflow(commands:Commands,getLlm?:()=>HarnessLlm|undefined, history?: ReturnType<typeof comparisonHistory>) {
  const reviews = reviewCommands(getLlm, history)
  const servers=new Map<string,ChildProcess>()
  commands.register({
    definitionId:'dsh-breeder/workflow',name:'breeder',recordInput:false,
    description:'Breeder 공정 관리 · 오프라인 검증',input:{hint:'[demo | race | status | migrate | run | compare | verify | review | stop]'},
    async handler({agent,rawInput,signal}) {
      const cwd=agent.session.header?.cwd
      if (!cwd || !isAbsolute(cwd)) return {kind:'error',text:'프로젝트를 먼저 여세요.'}
      const action=rawInput.trim()
      if (/^review(?:\s|$)/.test(action)) return reviews.handle(action,cwd,agent.session.id,signal)
      const local=join(homedir(),'.bun','bin',process.platform==='win32'?'bun.exe':'bun')
      const bun=existsSync(local)?local:'bun'
      const options={cwd:base,windowsHide:true}
      try {
        if (action==='stop') {
          const stopped=servers.get(cwd)?.kill()
          return {kind:'success',text:stopped?'관리 서버 종료 요청 완료':'열린 관리 서버 없음'}
        }
        if (['demo','race','status','migrate'].includes(action)) {
          const result=await promisify(execFile)(bun,[join(base,'scripts/workflow.ts'),action,cwd],{...options,timeout:300000})
          return {kind:'success',text:result.stdout.slice(0,8000)}
        }
        const request=/^(run|compare|verify) +(.{1,1000})$/.exec(action)
        if (action && !request) return {kind:'error',text:'/breeder [demo | race | status | migrate | run | compare | verify | review | stop]'}
        if (servers.has(cwd)) return {kind:'success',text:'관리 서버가 이미 실행 중입니다. /breeder stop 으로 종료할 수 있습니다.'}
        const llm=getLlm?.()
        const sessionId=agent.session.id
        const linked=!!llm && !!sessionId
        const proc=spawn(bun,[join(base,'scripts/manager.ts')],{...options,stdio:['pipe','pipe','ignore'],
          env:{...process.env,BREEDER_ACCOUNT_PIPE:linked?'1':'0',BREEDER_OPEN_PROJECT:cwd,BREEDER_REQUEST:request?.[2],BREEDER_MODE:request?.[1],BREEDER_SCOPE:request ? classify(request[2]) : undefined}})
        if(llm && sessionId) attachAccount(proc,llm,sessionId)
        servers.set(cwd,proc)
        proc.once('close',()=>servers.delete(cwd))
        await new Promise<void>((resolve,reject)=>{
          const timer=setTimeout(()=>{proc.kill();reject(Error('timeout'))},15000)
          proc.once('error',reject)
          proc.once('close',()=>{clearTimeout(timer);reject(Error('exit'))})
          proc.stdout.once('data',()=>{clearTimeout(timer);resolve()})
        })
        return {kind:'success',text:'현재 프로젝트의 공정 관리 화면을 열었습니다. 종료하려면 /breeder stop'}
      } catch {
        return {kind:'error',text:'Breeder 실행 실패 · Bun 설치와 DeepSeek Harness 경로를 확인하세요.'}
      }
    }
  })
  return ()=>{reviews.dispose();for (const child of servers.values()) child.kill()}
}
