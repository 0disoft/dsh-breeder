import { test, expect } from 'bun:test'
import { replayCache } from '../scripts/replay-cache'
import { experimentPlan } from '../src/experiment-plan'
import { deepSeek } from '../src/deepseek'
import { recheckReasons, trend, type Preferences } from '../src/management'
import { deployment, type State } from '../src/project-state'
import { versions } from '../src/versions'

test('only discovery fixtures with matching task, strategy and presentation are reused', () => {
  let calls = 0
  const cache = replayCache(':memory:', 'test', () => {
    calls++
    return {patch:{},host:'fixture',usage:null,toolCalls:0}
  })
  const request = {id:'a', strategy:'baseline' as const, task:'abc', taskHash:'task', strategyHash:'s', timeoutMs:20, phase:'guided'}
  try {
    cache.driver(request)
    expect(cache.driver({...request, phase:'random'})).toMatchObject({cached:true})
    expect(calls).toBe(1)
    for (const changed of [{taskHash:'new'}, {strategyHash:'new'}, {task:'other'}, {phase:'validation'}, {phase:'screen'}, {phase:'ablation'}]) {
      cache.driver({...request,...changed})
    }
    expect(calls).toBe(7)
  } finally { cache.close() }
})

test('role pricing, unknown usage and harness batch reservations share a single cap', () => {
  const { spending } = experimentPlan({model:'deepseek-flash', 'input-price':'1','output-price':'2', 'judge-input-price':'3',
    'judge-output-price':'4','max-requests':'10','max-tokens':'1000'})
  spending.reserve(10,20,'judge')({inputTokens:5,outputTokens:10})
  expect(spending.ledger.judge?.usd).toBeCloseTo(55/1e6,8)
  spending.reserve(20,10,'optimizer')(null)
  expect(spending.ledger.optimizer?.unknown).toBe(1)
  const settle = spending.reserve(400,400,'harness',8)
  expect(() => spending.reserve(1,1)).toThrow()
  settle({inputTokens:30,outputTokens:20},3)
  expect(spending.requests).toBe(5)
  expect(spending.tokens).toBe(95)
  expect(spending.ledger.harness).toMatchObject({requests:3, unknown:0, input:30,output:20})
  expect(() => experimentPlan({model:'deepseek-flash','judge-input-price':'3'})).toThrow()
})

test('ambiguous provider failures do not allow retries', async () => {
  const send = (async () => new Response('',{status:503})) as unknown as typeof fetch
  const client = deepSeek('deepseek-v4.1-flash-1214','fixture',1000,send)
  await expect(client.judge({})).rejects.toMatchObject({retryable:false})
})

test('suggestions require opt-in and separate current model, revision and failure category', () => {
  const entry = {id:'full' as const, hash:'hash', approvedAt:'', evidence:'receipt', model:'a@old', goal:'accuracy',
    versions, cases:'old', scope:'key', verifiedAt:'2026-01-01'}
  const state: State = {key:'key',revision:1,stack:[entry],library:[entry]}
  const pref: Preferences = {mode:'suggest',retention:90,outcomes:[]}
  for (let i=0;i<3;i++) pref.outcomes.push({model:'a@new',strategy:'full',source:'confirmed',status:'failure',passed:false,
    category:'기존 동작 변경',at:i,revision:1,deployment:deployment(state)})
  const reasons = () => recheckReasons(pref,state,'a@new',trend(pref,state,'a@new'),'new',Date.parse('2026-04-01'))
  expect(reasons()).toHaveLength(4)
  pref.outcomes[0].model = 'b@new'
  expect(reasons()).toHaveLength(3)
  pref.mode='observe'
  expect(reasons()).toEqual([])
})
