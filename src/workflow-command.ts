import type { HarnessLlm } from './account-host'
import type { comparisonHistory } from './review-history'
import { reviewCommands } from './chat-review'
import { bunPath, managerHost } from './manager-host'
import { translate } from './messages'
import { execFile } from 'node:child_process'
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
export function registerWorkflow(commands:Commands,getLlm?:()=>HarnessLlm|undefined, history?: ReturnType<typeof comparisonHistory>, manager = managerHost(getLlm)) {
  const reviews = reviewCommands(getLlm, history)

  commands.register({
    definitionId:'dsh-breeder/workflow',name:'breeder',recordInput:false,
    description:'Breeder · Workflow management',input:{hint:'[demo | race | status | migrate | run | compare | verify | review | lang | stop]'},
    async handler(input) {
      const id = input.agent.session.id ?? ''
      const selected = /^lang (en|ko|zh-Hans|hi|es|fr)$/.exec(input.rawInput.trim())
      if (selected) {
        manager.languages.set(id, selected[1])
        return { kind: 'success', text: translate('언어', selected[1]) + ' · ' + selected[1] }
      }
      const language = manager.languages.get(id) ?? 'en'
      const result = await execute(input, language)
      return result
    },
  })
  async function execute({agent,rawInput,signal}: Invocation, language: string): Promise<Result> {
      const t = (text: string) => translate(text, language)
      const id = agent.session.id ?? ''
      const cwd=agent.session.header?.cwd
      if (!cwd || !isAbsolute(cwd)) return {kind:'error',text:t('프로젝트를 먼저 여세요.')}
      const action=rawInput.trim()
      if (/^review(?:\s|$)/.test(action)) return reviews.handle(action,cwd,agent.session.id,signal,t)
      const options={cwd:base,windowsHide:true}
      try {
        if (action==='stop') {
          const stopped=manager.stop(id, cwd)
          return {kind:'success',text:t(stopped?'관리 서버 종료 요청 완료':'열린 관리 서버 없음')}
        }
        if (['demo','race','status','migrate'].includes(action)) {
          const result=await promisify(execFile)(bunPath,[join(base,'scripts/workflow.ts'),action,cwd],{...options,timeout:300000})
          return {kind:'success',text:t(result.stdout.slice(0,8000))}
        }
        const request=/^(run|compare|verify) +(.{1,1000})$/.exec(action)
        if (action && !request) return {kind:'error',text:'/breeder [demo | race | status | migrate | run | compare | verify | review | lang | stop]'}
        if (request) manager.queue(id, cwd, request[1], request[2])
        return {kind:'success',text:t(request ? '요청이 준비되었습니다. 설정에서 Breeder 공정 관리를 여세요.' : '설정에서 Breeder 공정 관리를 여세요.')}
      } catch {
        return {kind:'error',text:t('실험 실행 실패')}
      }
  }
  return () => { reviews.dispose(); manager.dispose() }
}
