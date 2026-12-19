import { expect, test } from 'bun:test'
import { harnessRelay } from '../scripts/harness-relay'
import { Spending } from '../src/spending'
import { benefit, evidence } from '../src/objective'
import { experimentPlan } from '../src/experiment-plan'
import { suiteFor } from '../src/suite'
import { runTrials } from '../src/benchmark'
import { validationMetrics } from '../src/evaluation'

test('per-turn reservation rejects unauthorized and over-budget requests before sending', async () => {
  const meter = new Spending({requests:1,tokens:2000})
  let calls = 0
  const mock = async () => {
    calls++
    return Response.json({model:'deepseek-v4.1-flash-1214',usage:{prompt_tokens:30,completion_tokens:10}})
  }
  const relay = harnessRelay('deepseek-v4.1-flash-1214','secret',meter,mock as unknown as typeof fetch)
  const request = (turn:number,token:string) => fetch(relay.url,{method:'POST',headers:{Authorization:'Bearer ' + token},body:JSON.stringify({turn,messages:[]})})
  try {
    expect((await request(1,'wrong')).status).toBe(403)
    expect((await request(1,relay.token)).ok).toBe(true)
    expect(meter.tokens).toBe(40)
    expect((await request(2,relay.token)).ok).toBe(false)
    expect(calls).toBe(1)
  } finally {relay.close()}
})

test('goal selection requires real measurements, repeats and pricing', () => {
  expect(() => experimentPlan({goal:'speed'})).toThrow()
  expect(() => experimentPlan({model:'deepseek-flash',goal:'cost'})).toThrow()
  expect(() => experimentPlan({goal:'stability'})).toThrow()
  const a = {strategy:'full' as const,passed:12,passAll:1,firstPass:1,regression:0,p95:60,tokensPerPass:100,usdPerPass:0.02}
  const b = {...a,passAll:0.5,p95:100,usdPerPass:0.04}
  for (const goal of ['cost','speed','stability'] as const) expect(benefit(a,b,{goal})).toBe(true)
  expect(benefit({...a,usdPerPass:null},b,{goal:'cost'})).toBe(false)
  expect(benefit(a,b,{goal:'speed',replay:true})).toBe(false)
})

test('multiple comparisons and repetitions are accounted for per independent task', async () => {
  const run = await runTrials(suiteFor('standard').holdout,{seed:42,repeats:2,maxRuns:100,strategies:['baseline','full'],timeoutMs:1000},
    () => ({patch:{},usage:null,host:'fixture',toolCalls:0}))
  const ids = [...new Set(run.records.map(r => r.id))]
  for (const row of run.records) if (row.strategy === 'full' && ids.indexOf(row.id) < 5) row.status = 'pass'
  expect(validationMetrics(run,'baseline')).toHaveLength(2)
  expect(evidence(run,'full','baseline',{},1)).toBe('verified')
  expect(evidence(run,'full','baseline',{},2)).toBe('promising')
  run.config.repeats = 1
  expect(evidence(run,'full','baseline',{},1)).toBe('insufficient')
})
