import { expect, test } from 'bun:test'
import { calculate, repairDiscovery, repairHoldout } from '../src/repair'
import { evaluate, present } from '../src/tasks'
import { suiteFor } from '../src/suite'
import { deepSeek } from '../src/deepseek'
import { runTrials } from '../src/benchmark'
import { repairAnswers } from './fixtures/repair-answers'

const tasks = [...repairDiscovery, ...repairHoldout]
const patch = (value: string) => ({ 'solution.ts': value })

test('repair tasks have broken originals, valid fixes and no collisions with replay IDs', () => {
  const standard = suiteFor('standard')
  const all = [...standard.discovery, ...standard.holdout, ...tasks]
  expect(new Set(all.map(t => t.id)).size).toBe(40)
  const inputs = present(tasks, 42, 1)
  for (const task of tasks) {
    const before = evaluate(task, patch(task.original))
    expect(before.status).toBe('unchanged')
    expect(before.checks.some(c => !c.passed)).toBe(true)
    expect(evaluate(task, patch(repairAnswers[task.id])).status).toBe('pass')
    expect(Object.keys(JSON.parse(inputs.get(task.id)!.input))).toEqual(['prompt', 'source', 'rules', 'output'])
  }
  expect(evaluate(tasks[0], patch('Math.floor(((x + 11) / 12))')).status).toBe('pass')
  expect(evaluate(tasks[0], patch('x')).status).toBe('wrong')
})

test('rejects malformed expressions, extra files, excessive nesting and undefined results', () => {
  for (const source of ['', 'x; process.exit()', 'Math.random()', 'x x', 'Math.abs(x, x)', '(x / 0)',
    'Math.min(x)', '10000', '01', 'Math.abs('.repeat(13) + 'x' + ')'.repeat(13), ' '.repeat(160) + 'x']) {
    expect(calculate(source, 4)).toBeNull()
    expect(evaluate(tasks[0], patch(source)).status).toBe('invalid-patch')
  }
  expect(calculate('Math.abs('.repeat(12) + 'x' + ')'.repeat(12), -2)).toBe(2)
  expect(evaluate(tasks[0], { ...patch('x'), '../tests.ts': 'x' }).status).toBe('forbidden-file')
})

test('API driver requests an expression and stores only grading evidence', async () => {
  let prompt = ''
  const client = deepSeek('deepseek-v4.1-flash-1214', 'fake', 1000, (async (_url: unknown, init: RequestInit) => {
    prompt = JSON.parse(String(init.body)).messages[0].content
    const content = JSON.stringify(patch(repairAnswers.pages))
    return Response.json({ model: 'deepseek-v4.1-flash-1214', choices: [{ message: { content } }] })
  }) as typeof fetch)
  const run = await runTrials([tasks[0]], { strategies: ['baseline'], seed: 42, repeats: 1, maxRuns: 1, timeoutMs: 1000 }, client.execute)
  expect(prompt).toContain('replacement expression')
  expect(run.records[0].status).toBe('pass')
  expect(JSON.stringify(run)).not.toContain(repairAnswers.pages)
})
