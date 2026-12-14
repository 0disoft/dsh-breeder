import { TrialFailure } from '../src/benchmark'
import { expect, test } from 'bun:test'
import { breed, experimentReport } from '../src/breed'
import { strategies } from '../src/index'
import { discovery, holdout } from '../src/suite'
import { evaluate } from '../src/tasks'
import type { Driver } from '../src/benchmark'
import replay from '../scripts/breed.json'

const config = { seed: 42, repeats: 2, maxRuns: 64, timeoutMs: 10000 }
const fixture: Driver = ({ id, strategy }) => ({
  patch: { 'solution.ts': (replay[id as keyof typeof replay] as Record<string, string>)[strategy] },
  host: 'test', usage: { inputTokens: 10, outputTokens: 2 }, toolCalls: 0,
})

test('combined inherits both instructions, with six discovery and four independent tasks', () => {
  expect(strategies.combined).toBe(strategies.reproduce + ' ' + strategies.boundary)
  const all = [...discovery, ...holdout]
  expect(new Set(all.map(task => task.id)).size).toBe(10)
  for (const task of all) {
    const { checks } = evaluate(task, { 'solution.ts': 'original' })
    expect(checks.some(check => !check.passed)).toBe(true)
    expect(evaluate(task, { 'solution.ts': replay[task.id as keyof typeof replay].combined }).status).toBe('pass')
  }
})

test('only baseline and search winner reach validation, and records regenerate the same report', async () => {
  const run = await breed(config, fixture)
  expect(run.search.records).toHaveLength(48)
  expect(run.validation?.records).toHaveLength(16)
  expect(run.validation?.config.strategies).toEqual(['baseline', 'combined'])
  expect(run.validation?.records.every(row => !discovery.some(task => task.id === row.id))).toBe(true)
  const result = experimentReport(run)
  expect(result.decision).toBe('예비 추천: combined')
  expect(result.markdown).toContain('| reproduce | 4 | 0 |')
  expect(result.markdown).toContain('| boundary | 4 | 0 |')
  expect(experimentReport(JSON.parse(JSON.stringify(run)))).toEqual(result)
})

test('a tie with one parent favors that parent, not combined', async () => {
  const run = await breed(config, request => fixture({
    ...request, strategy: request.strategy === 'reproduce' ? 'combined' : request.strategy,
  }))
  expect(run.validation?.config.strategies).toEqual(['baseline', 'reproduce'])
  expect(experimentReport(run).markdown).toContain('교배 효과를 확인하지 못했습니다')
})

test('no improvement is a completed experiment and consumes no validation tasks', async () => {
  const run = await breed(config, request => fixture({ ...request, strategy: 'baseline' }))
  expect(run.validation).toBeNull()
  const result = experimentReport(run)
  expect(result.incomplete).toBe(false)
  expect(result.decision).toContain('개선 없음')
})

test('validation regression vetoes a search win without selecting another candidate', async () => {
  const run = await breed(config, request => {
    if (request.strategy === 'combined' && request.id === 'hex-byte') {
      return { host: 'test', toolCalls: 0, usage: null, patch: {} }
    }
    return fixture(request)
  })
  expect(experimentReport(run).decision).toContain('기존 과제 실패')
  expect(run.validation?.records).toHaveLength(16)
})

test('a retry consumes the shared budget, including at the phase boundary', async () => {
  let calls = 0
  const run = await breed(config, request => {
    if (++calls === 1) throw new TrialFailure('transient')
    return fixture(request)
  })
  expect(calls).toBe(64)
  expect(run.validation?.records).toHaveLength(15)
  expect(experimentReport(run).incomplete).toBe(true)
  const limited = await breed({ ...config, maxRuns: 48 }, fixture)
  expect(limited.validation).toBeNull()
  expect(experimentReport(limited).incomplete).toBe(true)
})

test('do not compare different host versions or missing rows', async () => {
  const run = await breed(config, fixture)
  for (const row of run.validation!.records) row.host = 'changed'
  expect(experimentReport(run).incomplete).toBe(true)
  run.search.records.pop()
  expect(experimentReport(run).incomplete).toBe(true)
})

test('a different strategy hash in validation blocks recommendation', async () => {
  const run = await breed(config, fixture)
  run.validation!.records[0].strategyHash = 'different'
  expect(experimentReport(run).incomplete).toBe(true)
})

test('a tied validation may qualify for savings only with measured usage and bounded time', async () => {
  const run = await breed(config, request => {
    if (holdout.some(task => task.id === request.id)) return fixture({ ...request, strategy: 'combined' })
    return fixture(request)
  })
  const rows = run.validation!.records
  for (const row of rows) {
    row.elapsedMs = row.strategy === 'baseline' ? 100 : 110
    row.usage = { inputTokens: row.strategy === 'baseline' ? 100 : 90, outputTokens: 0 }
  }
  expect(experimentReport(run).decision).toBe('절약형 후보: combined')
  rows[0].usage = null
  expect(experimentReport(run).decision).toContain('개선 없음')
})
