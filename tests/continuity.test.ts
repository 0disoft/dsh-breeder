import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Spending } from '../src/spending'
import { projectKey } from '../src/project-state'
import { recordFailure, projectCases } from '../src/observations'
import { checkpoint } from '../scripts/checkpoint'
import { evolve } from '../src/evolve'
import type { TrialDriver } from '../src/benchmark'

test('budget reserves before sending and keeps unknown costs', () => {
  expect(() => new Spending({ requests: 1, cost: 1 })).toThrow()
  const meter = new Spending({ requests: 2, tokens: 100, cost: 0.0001, inputPrice: 1, outputPrice: 2 })
  expect(() => meter.reserve(50, 30)).toThrow()
  meter.reserve(50, 20)({ inputTokens: 10, outputTokens: 5 })
  expect(meter.tokens).toBe(15)
  meter.reserve(20, 20)(null)
  expect(meter.tokens).toBe(55)
  expect(() => meter.reserve(1, 1)).toThrow()
})

test('cases require approval for the selected scope and never change the default', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-case-'))
  try {
    const key = projectKey(root, 'bugfix')
    const { approval } = recordFailure(root, key, 'pages', 37, 4)
    expect(projectCases(root, key)).toEqual([])
    expect(() => recordFailure(root, projectKey(root), 'pages', 37, 4, approval)).toThrow()
    recordFailure(root, key, 'pages', 37, 4, approval)
    expect(projectCases(root, key)[0].checks).toContainEqual([37, 4])
    expect(projectCases(root, projectKey(root))).toEqual([])
    expect(() => projectKey(root, 'unknown')).toThrow()
  } finally { rmSync(root, { recursive: true }) }
})

test('resume after a proposal restores ordered results and budget without duplicate calls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'breeder-resume-'))
  try {
    const options = { seed: 42, timeoutMs: 1000, budget: 7 }
    let calls = 0
    async function run(stop: boolean) {
      const meter = new Spending({ requests: 80 })
      const cp = checkpoint(dir, options, meter, true)
      const execute: TrialDriver = () => {
        meter.reserve(0, 0)
        calls++
        return { host: 'fixture', patch: {}, usage: null, toolCalls: 0 }
      }
      return evolve(options, cp.driver(execute), cp.proposer(async input => {
        meter.reserve(0, 0)
        calls++
        return { id: input.choices[0].id, usage: null }
      }), row => {
        cp.progress(row)
        if (stop && calls === 15) throw Error('pause')
      })
    }
    await expect(run(true)).rejects.toThrow('pause')
    expect(() => checkpoint(dir, {}, new Spending({ requests: 80 }))).toThrow()
    const result = await run(false)
    expect(calls).toBe(result.initial.records.length + result.guided!.spent + result.random!.spent + result.validation!.records.length)
  } finally { rmSync(dir, { recursive: true }) }
})
