import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { workspace } from '../scripts/workspace.cjs'
import { codeTasks } from '../src/code-tasks'
import { respond } from '../scripts/lab.cjs'

test('workspace denies arbitrary paths and keeps sessions independent', async () => {
  const { files, example } = codeTasks[0]
  const a = workspace(files, example)
  const b = workspace(files, example)
  for (const file of ['../solution.ts', 'tests.ts', '__proto__', 'constructor']) {
    await expect(a.act({ op: 'write', file, source: 'x' })).rejects.toThrow()
  }
  await a.act({ op: 'write', file: 'solution.ts', source: 'x' })
  expect(b.files['solution.ts']).toBe(files['solution.ts'])
  expect(a.events).toHaveLength(1)
})

test('no provider access without approval or beyond eight turns', async () => {
  await expect(respond({ model: 'fake' }, {}, 1)).rejects.toThrow('not approved')
  await expect(respond({ model: 'fake' }, {}, 9)).rejects.toThrow('limit')
})

test('guest code has no host access, state resets and endless execution stops', () => {
  const source = 'function solve(x:number){if(x===1)while(true){};if(x===2)return process.pid;globalThis.count=(globalThis.count||0)+1;return globalThis.count}'
  const run = spawnSync('node', ['scripts/isolate.cjs'], { timeout: 4000, encoding: 'utf8',
    input: JSON.stringify({ files: { 'solution.ts': source }, inputs: [1,2,3,4] }) })
  expect(run.status).toBe(0)
  expect(JSON.parse(run.stdout)).toEqual([null,null,1,1])
})
