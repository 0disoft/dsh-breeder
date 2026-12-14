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
    return Response.json({ model: 'fixture', choices: [{ message: { content: JSON.stringify(replies.shift()) } }],
      usage: { prompt_tokens: 12, completion_tokens: 5 } })
  }
  const api = deepSeek('fixture', 'private-key', 1000, fake as typeof fetch)
  const feedback: Feedback = { current: 'combined', failures: { empty: 2 }, choices: [] }
  expect((await api.propose(feedback)).id).toBe('full')
  expect((await api.propose(feedback)).id).toBeNull()
  const result = await api.execute({ id: 'test', strategy: 'full', task: 'test', timeoutMs: 1000 })
  expect(result).toMatchObject({ patch: { 'solution.ts': 'strict' }, usage: { inputTokens: 12, outputTokens: 5 } })
  expect(sent.join('')).not.toContain('private-key')
  expect(sent[2]).toContain('Check input types')
  expect(() => deepSeek('fixture', undefined, 1000)).toThrow()
})

test('same winner is a search tie without suppressing a recommendation', async () => {
  const settings = { ...config, budget: 7, validationRepeats: 3, seed: 1500 }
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
