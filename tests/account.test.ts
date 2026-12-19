import {test,expect} from 'bun:test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {accountModels,accountCompletion,attachAccount,type HarnessLlm} from '../src/account-host'
import {compete} from '../scripts/competition'
import {single} from '../src/workflow'

const model={provider:'deepseek-account' as const,model:'deepseek-v4.1-flash-1214',inputPrice:0,outputPrice:0}
const llm:HarnessLlm={
  async listModels(provider){
    expect(provider).toBe('deepseek-account')
    return [{id:'deepseek-v4-pro'},{id:'deepseek-flash'},{id:'deepseek-v4.1-flash-1214'}]
  },
  async prepareCall(config){
    expect(config.provider).toBe('deepseek-account')
    return {config,async *stream(){
      yield {type:'reasoning-delta',text:'not output'}
      yield {type:'text-delta',text:'{"a.txt":"ok"}'}
      yield {type:'usage',usage:{inputTokens:4,cacheReadTokens:3,outputTokens:2}}
      yield {type:'finish',reason:{kind:'stop'}}
    }}
  }
}

test('account model discovery and completion cross a private manager pipe without API keys',async()=>{
  const code=`
    import {accountRequest} from './src/account-client'
    import {client} from './src/arena'
    import {Spending} from './src/spending'
    import assert from 'node:assert/strict'
    const models=await accountRequest('models',AbortSignal.timeout(2000))
    assert.deepEqual(models,['deepseek-v4.1-flash-1214'])
    const meter=new Spending({requests:2})
    const solve=client({provider:'deepseek-account',model:models[0],inputPrice:0,outputPrice:0},meter)
    const results=await Promise.all([0,1].map(i=>solve({prompt:'test',files:{'a.txt':'old'},example:['a.txt','ok']},'',i)))
    assert.equal(results[0].files['a.txt'],'ok')
    assert.equal(meter.tokens,18)
    assert.equal(meter.requests,2)
    assert.equal(results[1].usd,undefined)
    process.exit(0)
  `
  const child=spawn(process.execPath,['-e',code],{env:{...process.env,BREEDER_ACCOUNT_PIPE:'1',OPENAI_API_KEY:'',DEEPSEEK_API_KEY:''},windowsHide:true,timeout:4000,stdio:['pipe','pipe','inherit']})
  attachAccount(child,llm,'session')
  expect((await once(child,'exit'))[0]).toBe(0)
})
test('account plans neither invoke providers nor accept API role fallback',async()=>{
  const config={worker:model,frontier:model,optimizer:model,account:true,requests:10000,candidates:3}
  const plan=await compete('.','f'.repeat(64),single('baseline'),config)
  expect(plan).toMatchObject({plan:{config,custom:false}})
  await expect(compete('.','f'.repeat(64),single('baseline'),{...config,reviewer:{...model,provider:'openai'}})).rejects.toThrow('공급자')
})
test('model discovery respects timeout even when the host never responds', async () => {
  const host: HarnessLlm = { ...llm, listModels: () => new Promise(() => {}) }
  const controller = new AbortController()
  const pending = accountModels(host,controller.signal)
  const timeout = new DOMException('Expired','TimeoutError')
  controller.abort(timeout)
  await expect(pending).rejects.toBe(timeout)
})

test('cancelled account calls cannot return partial output',async()=>{
  await expect(accountCompletion(llm,'session',{model:'deepseek-v4.1-flash-1214',system:'',user:''},AbortSignal.abort())).rejects.toThrow()
})

test('closing the harness pipe rejects pending and subsequent requests without sending again',async()=>{
  const code=`
    import {accountRequest} from './src/account-client'
    import assert from 'node:assert/strict'
    const signal=AbortSignal.timeout(3000)
    await assert.rejects(accountRequest('models',signal),/하네스 연결 종료/)
    await assert.rejects(accountRequest('complete',signal),/하네스 연결 종료/)
    process.exit(0)
  `
  const child=spawn(process.execPath,['-e',code],{
    env:{...process.env,BREEDER_ACCOUNT_PIPE:'1'},windowsHide:true,timeout:4000,stdio:['pipe','pipe','inherit']
  })
  let output=''
  child.stdout.on('data',chunk=>{
    output+=chunk
    if(output.includes('\n') && !child.stdin.writableEnded) child.stdin.end()
  })
  expect((await once(child,'close'))[0]).toBe(0)
  expect(output.trim().split('\n')).toHaveLength(1)
})
