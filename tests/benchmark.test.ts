import { TrialFailure } from '../src/benchmark'
import { expect, test } from 'bun:test'
import { benchmark, report, type Config, type Response } from '../src/benchmark'
import { evaluate, tasks } from '../src/tasks'

const config: Config = { strategies: ['baseline', 'boundary'], repeats: 1, seed: 42, maxRuns: 12, timeoutMs: 500 }
const parser = tasks[0]
function answer(variant = 'strict'): Response {
  return { host: 'fixture', usage: null, toolCalls: 0, patch: { 'solution.ts': variant } }
}

test('all original implementations fail at least one check and approved fixes pass', () => {
  for (const [i, variant] of ['strict', 'clamp', 'points'].entries()) {
    expect(evaluate(tasks[i], answer('original').patch).checks.some(c => !c.passed)).toBe(true)
    expect(evaluate(tasks[i], answer(variant).patch).status).toBe('pass')
  }
  expect(evaluate(parser, {}).status).toBe('unchanged')
  expect(evaluate(parser, answer('finite').patch).status).toBe('wrong')
})

test('rejects extra files, traversal, prototype keys and unsupported source without execution', () => {
  for (const path of ['tests.ts', '../solution.ts', 'Solution.ts', '__proto__']) {
    expect(evaluate(parser, { 'solution.ts': 'strict', [path]: 'replace' }).status).toBe('forbidden-file')
  }
  for (const patch of [null, [], answer('constructor').patch, answer('throw new Error()').patch]) {
    expect(evaluate(parser, patch).status).toBe('invalid-patch')
  }
})

test('repeats are paired by task, not arrival order; only shared successes contribute costs', async () => {
  const run = await benchmark(tasks, config, ({ id, strategy, task }) => {
    expect(JSON.parse(task)).not.toHaveProperty('checks')
    const base = strategy === 'baseline'
    const result = answer(id === 'parse-zero' ? (base ? 'original' : 'strict') :
      id === 'page-limit' ? (base ? 'clamp' : 'round') : 'points')
    result.usage = { inputTokens: id === 'unicode-length' && base ? 16 : 10, outputTokens: 2 }
    return result
  })
  const output = report(run)
  expect(output.incomplete).toBe(false)
  expect(output.markdown).toContain('boundary | 2/3 | 2/3 | 1 | 1 | 1 | -6 |')
  expect(output.markdown).toContain('채택 제외: boundary')
  expect(run.records.every(row => row.taskHash.length === 64)).toBe(true)
})

test('unknown usage stays unknown even for a successful pair', async () => {
  const run = await benchmark([parser], config, () => answer())
  expect(report(run).markdown).toContain('1/1 | 1/1 | 0 | 0 | 1 | 미측정')
})

test('timeout counts as failure without retry; budget includes retries', async () => {
  const run = await benchmark([parser], config, request => request.strategy === 'baseline' ? answer() : 'timeout')
  expect(run.records).toHaveLength(2)
  expect(report(run).markdown).toContain('채택 제외')
  const partial = await benchmark([parser], { ...config, maxRuns: 1 }, () => { throw Error('private detail') })
  expect(partial.records).toHaveLength(1)
  expect(report(partial).markdown).toContain('실행 예산 소진')
  expect(JSON.stringify(partial)).not.toContain('private detail')
})

test('transient failure retries once; repeated failure or missing pair blocks decision', async () => {
  let attempts = 0
  const run = await benchmark([parser], config, () => {
    if (++attempts === 1) throw new TrialFailure('transient')
    return answer()
  })
  expect(attempts).toBe(3)
  expect(report(run).incomplete).toBe(false)
  run.records.pop()
  expect(report(run).incomplete).toBe(true)
  const invalid = await benchmark([parser], config, () => { throw new TrialFailure('transient') })
  expect(invalid.records).toHaveLength(4)
  expect(report(invalid).incomplete).toBe(true)
})

test('rejects mixed versions, duplicated strategies and invalid budgets', async () => {
  const mixed = await benchmark([parser], config, ({ strategy }) => ({ ...answer(), host: strategy }))
  expect(report(mixed).incomplete).toBe(true)
  await expect(benchmark(tasks, { ...config, maxRuns: 0 }, () => answer())).rejects.toThrow()
  await expect(benchmark(tasks, { ...config, strategies: ['baseline', 'baseline'] }, () => answer())).rejects.toThrow()
})

test('seed reproduces strategy order across repeated runs', async () => {
  const play = async () => {
    const run = await benchmark(tasks, { ...config, repeats: 2 }, () => answer())
    return run.records.map(row => [row.repeat, row.id, row.strategy])
  }
  expect(await play()).toEqual(await play())
})
