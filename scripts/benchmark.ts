import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { benchmark, report, type Driver } from '../src/benchmark'
import { tasks } from '../src/tasks'
import { version } from '../package.json'
import { createHash } from 'node:crypto'
import { executable, hostScript } from './desktop'

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    replay: { type: 'string', default: join(import.meta.dir, 'replay.json') },
    seed: { type: 'string', default: '42' },
    repeats: { type: 'string', default: '1' },
    'max-runs': { type: 'string', default: '12' },
    'timeout-ms': { type: 'string', default: '10000' },
  },
})
const replayFile = Bun.file(values.replay)
if (replayFile.size > 65536) throw new Error('Replay file exceeds 64 KiB')
const replay: Record<string, Record<string, string>> = await replayFile.json()
const replayHash = createHash('sha256').update(JSON.stringify(replay)).digest('hex')
const strategies = ['baseline', 'boundary'] as const
for (const task of tasks) {
  for (const id of strategies) {
    const variant = replay?.[task.id]?.[id]
    if (typeof variant !== 'string' || !Object.hasOwn(task.variants, variant)) {
      throw new Error('Missing or unknown variant: ' + task.id + '/' + id)
    }
  }
}
const execute: Driver = ({ id, strategy, task, timeoutMs }) => {
  const answer = JSON.stringify({ 'solution.ts': replay[id][strategy] })
  const result = spawnSync(executable, ['--expose-internals', hostScript, '--replay'], {
    input: JSON.stringify({ task, strategy, answer }),
    timeout: timeoutMs,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
  })
  if (result.error?.code === 'ETIMEDOUT') return 'timeout'
  if (result.error || result.status !== 0) throw new Error('Host failed')
  return JSON.parse(result.stdout)
}

const config = {
  seed: Number(values.seed), repeats: Number(values.repeats),
  maxRuns: Number(values['max-runs']), timeoutMs: Number(values['timeout-ms']),
}
console.log('오프라인 고정 응답 · 최대 ' + config.maxRuns + '회(재시도 포함) · 유료 호출 없음')
const run = await benchmark(tasks, { ...config, strategies: [...strategies] }, execute)
const { markdown, incomplete } = report(run)
const dir = join(import.meta.dir, '../.cache/benchmarks', new Date().toISOString().replaceAll(':', '-'))
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'records.json'), JSON.stringify({ model: 'offline-replay', version, replayHash, ...run }, null, 2))
writeFileSync(join(dir, 'report.md'), markdown)
console.log(markdown)
console.log(dir)
if (incomplete) process.exitCode = 2
