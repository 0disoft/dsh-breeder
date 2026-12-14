import { expect, test } from 'bun:test'
import { mkdtempSync, appendFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalog } from '../scripts/catalog'
import { checkpoint } from '../scripts/checkpoint'
import { runTrials } from '../src/benchmark'
import { validationMetrics } from '../src/evaluation'
import { experimentPlan, roleConfig } from '../src/experiment-plan'
import { deepSeek } from '../src/deepseek'
import { suiteFor } from '../src/suite'
import { Spending } from '../src/spending'

test('shared plan defaults to one worker, budgets one optional advisory and rejects offline mixing', () => {
  const single = experimentPlan({ model: 'worker' })
  expect(single.roles!.optimizer).toBe(single.roles!.worker)
  const split = experimentPlan({ model: 'worker', optimizer: 'planner', judge: 'reviewer' })
  expect(split.limit).toBe(single.limit + 1)
  expect(split.roles!.optimizer.model).toBe('planner')
  expect(split.signature).not.toBe(single.signature)
  expect(experimentPlan({}).limit).toBe(0)
  expect(() => experimentPlan({ judge: 'reviewer' })).toThrow()
  expect(() => experimentPlan({ model: 'w', 'max-cost': '1' })).toThrow()
  expect(() => experimentPlan({ 'validation-repeats': '11' })).toThrow()
})

test('custom provider has separate credential and no native thinking option', async () => {
  const role = roleConfig('judge', 'vendor/reviewer', { BREEDER_JUDGE_BASE_URL: 'https://example.org/v1/' })
  expect(role.credential).toBe('BREEDER_JUDGE_API_KEY')
  expect(() => roleConfig('judge', 'j', { BREEDER_JUDGE_BASE_URL: 'http://example.org' })).toThrow()
  const send = async (url: unknown, init: RequestInit) => {
    expect(url).toBe('https://example.org/v1/chat/completions')
    expect(JSON.parse(String(init.body)).thinking).toBeUndefined()
    return Response.json({ model: role.model, choices: [{ message: { content: JSON.stringify({ verdict: 'uncertain' }) } }] })
  }
  const meter = new Spending({ requests: 1 })
  const api = deepSeek(role.model, 'fake', 500, send as typeof fetch, meter, role.endpoint)
  expect(await api.judge({})).toBe('uncertain')
  await expect(api.judge({})).rejects.toThrow()
})

test('validation counts failed work against successes and preserves missing values', async () => {
  const tasks = suiteFor('smoke').discovery.slice(0, 2)
  const run = await runTrials(tasks, { strategies: ['baseline', 'combined'], seed: 42, timeoutMs: 500, repeats: 1, maxRuns: 4 },
    ({ id, strategy }) => ({ host: 'fake', toolCalls: 0, usage: { inputTokens: 10, outputTokens: 5 },
      patch: { 'solution.ts': strategy === 'combined' && id === tasks[1].id ? 'bad' : tasks.find(t => t.id === id)!.answer } }))
  for (const row of run.records) row.elapsedMs = row.id === tasks[0].id ? 10 : 30
  const metrics = validationMetrics(run, 'baseline', { inputPrice: 1, outputPrice: 2 })
  expect(metrics[1]).toMatchObject({ firstPass: 0.5, regression: 0.5, p95: 30, tokensPerPass: 30, usdPerPass: 0.00004 })
  run.records.find(row => row.strategy === 'combined')!.usage = null
  expect(validationMetrics(run, 'baseline')[1].tokensPerPass).toBeNull()
})

test('checkpoint rejects appended events; catalog rebuild preserves legacy scope and pages', async () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-index-'))
  const old = join(root, 'old')
  const index = catalog(root, old)
  try {
    const dir = join(old, 'old.1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'records.json'), JSON.stringify({ kind: 'evolution', project: 'p', model: 'offline-replay' }))
    index.rebuild()
    expect(index.page('p', true).ids).toEqual(['old.1'])
    for (let i = 0; i < 51; i++) index.add('run.' + i, 'p', false)
    expect(index.page('p', false).ids).toHaveLength(50)
    expect(index.page('p', false, 50).more).toBe(false)
    expect(index.page('other', false).ids).toHaveLength(0)
    const restore = () => checkpoint(root, {}, new Spending({ requests: 2 }), true)
    const cp = restore()
    await cp.proposer(async () => ({ id: 'full', usage: null }))({ current: 'baseline', failures: {}, choices: [{ id: 'full', instruction: '', parents: [], changes: [] }] })
    expect(() => restore().verify()).toThrow()
    appendFileSync(join(root, 'events.jsonl'), '{}\n')
    expect(restore).toThrow('Invalid checkpoint events')
  } finally {
    index.close()
    rmSync(root, { recursive: true, maxRetries: 3 })
  }
})
