import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { benchmark, report, type Driver } from '../src/benchmark'
import { breed, experimentReport, population } from '../src/breed'
import { discovery, holdout } from '../src/suite'
import { tasks } from '../src/tasks'
import { version } from '../package.json'
import { createHash } from 'node:crypto'
import { executable, hostScript } from './desktop'

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    breed: { type: 'boolean' },
    replay: { type: 'string' },
    seed: { type: 'string', default: '42' },
    repeats: { type: 'string' },
    'max-runs': { type: 'string' },
    'timeout-ms': { type: 'string', default: '10000' },
  },
})
const replayFile = Bun.file(values.replay ?? join(import.meta.dir, values.breed ? 'breed.json' : 'replay.json'))
if (replayFile.size > 65536) throw new Error('Replay file exceeds 64 KiB')
const replay: Record<string, Record<string, string>> = await replayFile.json()
const replayHash = createHash('sha256').update(JSON.stringify(replay)).digest('hex')
const strategies = ['baseline', 'boundary'] as const
const suite = values.breed ? [...discovery, ...holdout] : tasks
for (const task of suite) {
  for (const id of values.breed ? population : strategies) {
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
  seed: Number(values.seed), repeats: Number(values.repeats ?? (values.breed ? 2 : 1)),
  maxRuns: Number(values['max-runs'] ?? (values.breed ? 64 : 12)), timeoutMs: Number(values['timeout-ms']),
}
console.log('오프라인 고정 응답 · 최대 ' + config.maxRuns + '회(재시도 포함) · 유료 호출 없음')
const run = values.breed
  ? await breed(config, execute)
  : await benchmark(tasks, { ...config, strategies: [...strategies] }, execute)
const { markdown, incomplete } = 'search' in run ? experimentReport(run) : report(run)
const dir = join(import.meta.dir, '../.cache/benchmarks', new Date().toISOString().replaceAll(':', '-'))
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'records.json'), JSON.stringify({ model: 'offline-replay', version, replayHash, ...run }, null, 2))
writeFileSync(join(dir, 'report.md'), markdown)
console.log(markdown)
console.log(dir)
if (incomplete) process.exitCode = 2
