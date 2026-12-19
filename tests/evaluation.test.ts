import { expect, test } from 'bun:test'
import { runTrials, TrialFailure, type Response } from '../src/benchmark'
import { groupTrials } from '../src/evaluation'
import { deepSeek } from '../src/deepseek'
import { assessEvolution, evolve, evolutionReport } from '../src/evolve'
import { suiteFor } from '../src/suite'
import { decodePatch, evaluate, present } from '../src/tasks'

const { discovery, holdout } = suiteFor('standard')
const options = { seed: 42, budget: 7, timeoutMs: 500 }
const runConfig = { ...options, repeats: 1, maxRuns: 2, strategies: ['baseline' as const] }
const answer: Response = { host: 'fake', patch: {}, toolCalls: 0, usage: null }
const first = async () => ({ id: 'full', usage: null })

test('30 disjoint tasks each have exactly one implementation passing every independent check', () => {
  const all = [...discovery, ...holdout]
  expect(new Set(all.map(task => task.id)).size).toBe(30)
  for (const task of all) {
    expect(Object.keys(task.descriptions).sort()).toEqual(Object.keys(task.variants).sort())
    const correct = Object.keys(task.variants).filter(id => {
      const result = evaluate(task, { 'solution.ts': id })
      return result.checks.length > 0 && result.checks.every(check => check.passed)
    })
    expect(correct).toEqual([task.answer])
  }
})

test('always choosing any fixed position scores one third across seeds and repetitions', () => {
  for (const batch of [discovery, holdout]) {
    for (const seed of [0, 42, 4294967295]) {
      for (const repeat of [1, 2]) {
        const presentations = present(batch, seed, repeat)
        const scores = [0, 0, 0]
        for (const task of batch) {
          const { input, decode } = presentations.get(task.id)!
          const modelInput = JSON.parse(input)
          expect(Object.keys(modelInput)).toEqual(['prompt', 'variants', 'output'])
          for (const [index, [id]] of modelInput.variants.entries()) {
            expect(id).toMatch(/^[0-9a-f]{12}$/)
            const patch = decodePatch({ 'solution.ts': id }, decode)
            if (evaluate(task, patch).status === 'pass') scores[index]++
          }
        }
        expect(scores).toEqual([batch.length / 3, batch.length / 3, batch.length / 3])
      }
    }
  }
})

test('same input for competitors, different on repeat, no internal ID accepted over API', async () => {
  const run = await runTrials([discovery[0]], {
    ...runConfig, strategies: ['baseline', 'full'], repeats: 2, maxRuns: 4,
  }, () => ({ ...answer, patch: { 'solution.ts': 'strict' }, format: 'public' }))
  const [one, two, three] = run.records
  expect(one.presentationHash).toBe(two.presentationHash)
  expect(three.presentationHash).not.toBe(one.presentationHash)
  expect(one.status).toBe('invalid-patch')
  expect(groupTrials(run).incomplete).toBe(false)
  two.presentationHash = 'different'
  expect(groupTrials(run).incomplete).toBe(true)
})

test('initial and holdout transient failures use independent reserve without losing pairs', async () => {
  const failed = new Set<string>()
  const run = await evolve(options, request => {
    if (['parse-zero', 'hex-byte'].includes(request.id) && !failed.has(request.id)) {
      failed.add(request.id)
      throw new TrialFailure('transient')
    }
    return answer
  }, first)
  expect(run.initial.records).toHaveLength(13)
  expect(run.validation?.records.length).toBe(run.validation!.planned + 1)
  expect(assessEvolution(run).outcome).not.toBe('pending')
  expect(evolutionReport(run, true).recommended).toEqual(assessEvolution(run).recommended)
  expect(JSON.stringify(run)).not.toContain('do not persist')
})

test('one proposal retry counts against its own search cap', async () => {
  let calls = 0
  const run = await evolve({ ...options, budget: 8 }, () => answer, async () => {
    if (++calls === 1) throw new TrialFailure('rate-limit')
    return first()
  })
  expect(run.guided?.spent).toBe(8)
  expect(run.guided?.proposalRetries).toBe(1)
  expect(assessEvolution(run).outcome).not.toBe('pending')
})

test('auth, balance and permanent request failures stop immediately without echoing provider payloads', async () => {
  for (const [status, kind] of [[401, 'auth'], [402, 'balance'], [422, 'request']] as const) {
    let calls = 0
    const client = deepSeek('deepseek-v4.1-flash-1214', 'fake', 1000, Object.assign(async () => {
      calls++
      return new Response('private', { status })
    }, {preconnect:fetch.preconnect}))
    const run = await runTrials(discovery, runConfig, client.execute)
    expect(calls).toBe(1)
    expect(run.records[0].failure).toBe(kind)
    expect(run.stopped).toBe(true)
    expect(JSON.stringify(run)).not.toContain('private')
  }
})

test('429 retries once and the adapter decodes an anonymous answer without leaking test data', async () => {
  let calls = 0
  const client = deepSeek('deepseek-v4.1-flash-1214', 'fake', 1000, (async (_url: unknown, init: RequestInit) => {
    if (++calls === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
    const input = JSON.parse(JSON.parse(String(init.body)).messages[1].content)
    const [id] = input.variants.find(([, text]: string[]) => text === discovery[0].descriptions.strict)
    return Response.json({ model: 'deepseek-v4.1-flash-1214', choices: [{ message: { content: JSON.stringify({ 'solution.ts': id }) } }] })
  }) as typeof fetch)
  const rows: string[] = []
  const run = await runTrials([discovery[0]], runConfig, client.execute, row => rows.push(row.status))
  expect(rows).toEqual(['error', 'pass'])
  expect(run.records[0].failure).toBe('rate-limit')
  expect(groupTrials(run).incomplete).toBe(false)
})
