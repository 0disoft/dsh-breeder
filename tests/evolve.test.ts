import { validationMetrics } from '../src/evaluation'
import { TrialFailure } from '../src/benchmark'
import { expect, test } from 'bun:test'
import { deepSeek } from '../src/deepseek'
import { assessEvolution, requestPlan, evolve, evolutionReport, type Feedback, type Propose } from '../src/evolve'
import type { TrialDriver } from '../src/benchmark'
import { discovery, holdout } from '../src/suite'
import replay from '../scripts/breed.json'

const config = { seed: 42, budget: 21, timeoutMs: 1000 }
const first: Propose = async input => ({ id: input.choices[0].id, usage: null })
const flat: TrialDriver = () => ({ patch: {}, usage: null, host: 'test', toolCalls: 0 })
const perfect: TrialDriver = request => ({
  patch: { 'solution.ts': replay[request.id as keyof typeof replay].combined },
  usage: null, host: 'test', toolCalls: 0,
})

test('compound proposals accept only reviewed clauses and are bound to the evaluated instruction', async () => {
  const settings = { ...config, rules: true, budget: 7 }
  const proposal = { id: 'full', when: 'rounding', action: 'adjacent', usage: null }
  const run = await evolve(settings, r => r.strategy.startsWith('rule:') ? perfect(r) : flat(r), async () => proposal)
  expect(assessEvolution(run).recommended).toBe('rule:full:rounding:adjacent')
  run.guided!.generations[0].candidate.instruction = 'modified'
  expect(assessEvolution(run).outcome).toBe('pending')
  const invalid = await evolve(settings, flat, async () => ({ ...proposal, action: 'constructor' }))
  expect(invalid.guided?.stop).toBe('invalid')
  const disabled = await evolve(config, flat, async () => proposal)
  expect(disabled.guided?.stop).toBe('invalid')
})

test('efficiency decisions require measured savings without regression and respect the time threshold', async () => {
  const run = await evolve({ ...config, seed: 0, goal: 'economy', budget: 7 }, r => ({
    host: 'fake', toolCalls: 0, patch: { 'solution.ts': replay[r.id as keyof typeof replay].combined },
    usage: { inputTokens: r.strategy === 'full' ? 80 : 100, outputTokens: 0 },
  }), async () => ({ id: 'full', usage: null }))
  for (const row of run.validation!.records) row.elapsedMs = row.strategy === 'full' ? 120 : 100
  expect(assessEvolution(run).recommended).toBe('full')
  run.options.goal = 'accuracy'
  expect(assessEvolution(run).recommended).toBeNull()
  run.options.goal = 'balanced'
  expect(assessEvolution(run).recommended).toBeNull()
  run.options.goal = 'economy'
  const row = run.validation!.records.find(r => r.strategy === 'full')!
  row.usage = null
  expect(assessEvolution(run).recommended).toBeNull()
  row.usage = { inputTokens: 1, outputTokens: 0 }
  row.status = 'timeout'
  expect(assessEvolution(run).recommended).toBeNull()
})

test('offline discovery shares duplicates but all three validation repetitions execute independently', async () => {
  let calls = 0
  const run = await evolve({ ...config, seed: 0, budget: 7, replay: true, validationRepeats: 3 }, r => {
    calls++
    return r.strategy === 'full' ? perfect(r) : flat(r)
  }, async () => ({ id: 'full', usage: null }))
  expect(run.random!.generations[0].reused).toBe(true)
  expect(calls).toBe(3 * discovery.length + run.validation!.planned)
  const metrics = () => validationMetrics(run.validation!, 'baseline').find(m => m.strategy === 'full')!
  expect(metrics().passAll).toBe(1)
  run.validation!.records.find(row => row.strategy === 'full')!.status = 'timeout'
  expect(metrics().passAll).toBe(0.75)
})

test('charges proposals and stops both arms after two generations without improvement', async () => {
  const run = await evolve(config, flat, first)
  expect(run.guided?.spent).toBe(14)
  expect(run.random?.spent).toBe(12)
  expect(run.guided?.stop).toBe('stalled')
  expect(run.random?.stop).toBe('stalled')
  expect(evolutionReport(run, true).decision).toContain('고정 조합 유지')
})

test('only aggregates reach the proposer; deduplication, crossover, validation and reporting', async () => {
  const seen: Feedback[] = []
  let validating = false
  const ids = ['contract', 'full', 'reproduce']
  const run = await evolve(config, request => {
    if (holdout.some(task => task.id === request.id)) validating = true
    if (request.strategy === 'full') return perfect(request)
    if (request.strategy === 'contract' && request.id === discovery[0].id) return perfect(request)
    return flat(request)
  }, async input => {
    expect(validating).toBe(false)
    const id = ids[seen.length]
    seen.push(input)
    return { id, usage: { inputTokens: 11, outputTokens: 2 } }
  })
  expect(seen[0].failures).toEqual({ unchanged: 6 })
  expect(seen[1].failures).toEqual({ unchanged: 5 })
  expect(seen[1].choices.some(choice => choice.id === 'contract')).toBe(false)
  expect(seen[1].choices.find(choice => choice.id === 'full')?.parents).toHaveLength(2)
  expect(run.guided?.best).toBe('full')
  expect(run.guided?.spent).toBe(21)
  expect(validating).toBe(true)
  expect(evolutionReport(run, true).decision).toBe('예비 추천: full')
  expect(evolutionReport(JSON.parse(JSON.stringify(run)), true)).toEqual(evolutionReport(run, true))
})

test('a higher score cannot erase a previous success', async () => {
  const run = await evolve({ ...config, budget: 7 }, request => {
    const started = ['baseline', 'combined'].includes(request.strategy)
    return started === (request.id === discovery[0].id) ? perfect(request) : flat(request)
  }, first)
  expect(run.guided?.best).toBe('combined')
  expect(run.guided?.generations[0].improved).toBe(false)
})

test('unknown, duplicate and failed proposals cannot run or leak data', async () => {
  for (const id of ['combined', 'constructor', 'unexpected', null]) {
    const run = await evolve(config, flat, async () => ({ id, usage: null }))
    expect(run.guided?.stop).toBe('invalid')
    expect(run.guided?.spent).toBe(1)
    expect(run.validation).toBeNull()
    expect(evolutionReport(run, true).incomplete).toBe(true)
  }
  const run = await evolve(config, flat, async () => { throw Error('private') })
  expect(JSON.stringify(run)).not.toContain('private')
})

test('retry cannot overrun the generation budget and invalid limits start no work', async () => {
  let calls = 0
  const run = await evolve({ ...config, budget: 7 }, request => {
    if (++calls === 13) throw new TrialFailure('transient')
    return flat(request)
  }, first)
  expect(calls).toBe(18)
  expect(run.guided?.spent).toBe(7)
  expect(run.guided?.stop).toBe('incomplete')
  expect(run.validation).toBeNull()
  await expect(evolve({ ...config, budget: 65 }, flat, first)).rejects.toThrow()
})

test('API adapter accepts strict JSON, records measured usage, rejects extra fields and redirects', async () => {
  const sent: string[] = []
  const replies = [{ id: 'full' }, { id: 'full', extra: true }, { 'solution.ts': 'strict' }]
  const fake = async (_url: unknown, init?: RequestInit) => {
    expect(init?.redirect).toBe('error')
    sent.push(String(init?.body))
    return Response.json({ model: 'deepseek-v4.1-flash-1214', choices: [{ message: { content: JSON.stringify(replies.shift()) } }],
      usage: { prompt_tokens: 12, completion_tokens: 5 } })
  }
  const api = deepSeek('deepseek-v4.1-flash-1214', 'private-key', 1000, fake as typeof fetch)
  const feedback: Feedback = { current: 'combined', failures: { empty: 2 }, choices: [] }
  expect((await api.propose(feedback)).id).toBe('full')
  expect((await api.propose(feedback)).id).toBeNull()
  const result = await api.execute({ id: 'test', strategy: 'full', task: 'test', timeoutMs: 1000 })
  expect(result).toMatchObject({ patch: { 'solution.ts': 'strict' }, usage: { inputTokens: 12, outputTokens: 5 } })
  expect(sent.join('')).not.toContain('private-key')
  expect(sent[2]).toContain('Check input types')
  expect(() => deepSeek('deepseek-v4.1-flash-1214', undefined, 1000)).toThrow()
})

test('same winner is a search tie without suppressing a recommendation', async () => {
  const settings = { ...config, budget: 7, validationRepeats: 3, seed: 0 }
  const run = await evolve(settings, r => r.strategy === 'full' ? perfect(r) : flat(r), async () => ({ id: 'full', usage: null }))
  expect(run.random?.best).toBe('full')
  expect(assessEvolution(run)).toMatchObject({ recommended: 'full', search: 'tie' })
  const report = evolutionReport(run, true)
  expect(report.markdown).toContain('개선 4개')
  expect(report.markdown).toContain('12/12')
  expect(report.markdown).toContain('추가 검증 필요')
  run.options.validationRepeats = 2
  expect(assessEvolution(run).outcome).toBe('pending')
})

test('plan caps validation repeats and rejects unknown failures without retry', async () => {
  expect(requestPlan({ ...config, validationRepeats: 3 }).limit).toBe(104)
  for (const validationRepeats of [0, 1.5, 11]) expect(() => requestPlan({ ...config, validationRepeats })).toThrow()
  const run = await evolve(config, () => { throw Error('private') }, first)
  expect(run.initial.records).toHaveLength(1)
  expect(run.initial.records[0].failure).toBe('unknown')
  expect(JSON.stringify(run)).not.toContain('private')
})


test('adaptive discovery prunes regressions but never truncates validation or ablations', async () => {
  const settings = { ...config, adaptive: true, concurrency: 2, validationRepeats: 2 }
  const run = await evolve(settings, r => r.strategy === 'combined' ? perfect(r) : flat(r), first)
  const ablation = run.guided!.generations[0]
  expect(ablation.candidate.changes[0]).toContain('제거:')
  expect(ablation.run.planned).toBe(discovery.length)
  const short = run.random!.generations.find(g => g.run.pruned)!
  expect(short.run.planned).toBeLessThan(discovery.length)
  expect(run.validation!.records.length).toBe(holdout.length * run.validation!.config.strategies.length * 2)
  expect(assessEvolution(run).outcome).not.toBe('pending')
  short.improved = true
  expect(assessEvolution(run).outcome).toBe('pending')
})

test('parallel driver bounds active calls and rejects invalid limits before dispatch', async () => {
  let active = 0, peak = 0
  const execute: TrialDriver = async request => {
    peak = Math.max(peak, ++active)
    await Bun.sleep(2)
    active--
    return perfect(request)
  }
  await expect(evolve({ ...config, concurrency: 5 }, execute, first)).rejects.toThrow()
  expect(peak).toBe(0)
  const run = await evolve({ ...config, concurrency: 3, budget: 7 }, execute, first)
  expect(peak).toBe(3)
  expect(active).toBe(0)
  expect(run.guided!.spent).toBeLessThanOrEqual(7)
  expect(run.random!.spent).toBeLessThanOrEqual(7)
})

test('frontier keeps time/token alternatives but excludes a dominated strategy', async () => {
  const run = await evolve({ ...config, budget: 7 }, perfect, first)
  for (const row of run.validation!.records) {
    row.elapsedMs = row.strategy === 'combined' ? 5 : 10
    row.usage = { inputTokens: row.strategy === 'baseline' ? 10 : 30, outputTokens: 0 }
  }
  const ids = evolutionReport(run,false).alternatives.map(m => m.strategy)
  expect(ids).toEqual(['baseline','combined'])
})

test('portfolio screens, measures single omissions and fails closed for missing or changed evidence', async () => {
  const options = { ...config, portfolio:true, replay:true }
  const history: Feedback[] = []
  let calls = 0
  const run = await evolve(options, request => {
    calls++
    return request.strategy === 'full' ? perfect(request) : flat(request)
  }, async feedback => {
    calls++
    history.push(feedback)
    return { id: (feedback.choices.find(c => c.id === 'full') ?? feedback.choices[0]).id, usage:null }
  })
  expect(calls).toBeLessThanOrEqual(requestPlan(options).limit)
  expect(history[1].previousAttempts?.[0].recovered).toBeGreaterThan(0)
  expect(run.screen?.config.strategies).toEqual(['full'])
  expect(run.ablation?.config.strategies).toEqual(['full','boundaryContract','reproduceContract','combined'])
  expect(assessEvolution(run).recommended).toBe('full')
  expect(evolutionReport(run,true).markdown).toContain('행동별 제거 실험')
  expect(assessEvolution({...run,screen:undefined}).outcome).toBe('pending')
  run.ablation!.records.pop()
  expect(assessEvolution(run).outcome).toBe('pending')
})
