import {expect,test} from 'bun:test'
import {accountCompletion, type HarnessLlm} from '../src/account-host'
import {deepSeek} from '../src/deepseek'
import {verifiedFlash} from '../src/flash-model'
import {Spending} from '../src/spending'

const id = 'deepseek-flash'
const name = 'DeepSeek-V4.1-Flash'
const entry = (text:string) => ({id,name,client_metadata:{'deepseek-harness':{badge:{text}}}})

test('a moving alias is checked before every generation, including within one experiment', async () => {
  let badge = '1214'
  let posts = 0
  const send = Object.assign(async (url:Parameters<typeof fetch>[0], init?:RequestInit) => {
    if (String(url)==='https://api.deepseek.com/models') return Response.json({data:[entry(badge)]})
    posts++
    expect(JSON.parse(String(init?.body)).model).toBe(id)
    return Response.json({model:id,choices:[{message:{content:'{"verdict":"uncertain"}'}}]})
  }, {preconnect:fetch.preconnect})
  const meter = new Spending({requests:2})
  const api = deepSeek(id,'fixture',1000,send,meter)
  expect(await api.judge({})).toBe('uncertain')
  badge = '1017'
  await expect(api.judge({})).rejects.toThrow('1214')
  expect(posts).toBe(1)
  expect(meter.requests).toBe(1)
})

test('account model metadata must identify the exact release before preparing a call', async () => {
  expect(verifiedFlash({id,name,badge:{text:'1214'}})).toBe(true)
  expect(verifiedFlash({id,name})).toBe(false)
  expect(verifiedFlash({...entry('1214'),id:'deepseek-v4-pro'})).toBe(false)
  let prepared = false
  const host:HarnessLlm = {
    async listModels(){return [entry('1017'), {id:'deepseek-v4-pro'}]},
    async prepareCall(){prepared=true; throw Error('Unexpected generation')}
  }
  for (const model of [id,'deepseek-v4-pro','deepseek-v4.1-flash-1017']) {
    await expect(accountCompletion(host,'session',{model,system:'',user:''},AbortSignal.timeout(500))).rejects.toThrow('1214')
  }
  expect(prepared).toBe(false)
})
