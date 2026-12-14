import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { benchmark, report } from '../src/benchmark'
import { breed, experimentReport, population } from '../src/breed'
import { discovery, holdout } from '../src/suite'
import { journal } from './journal'
import { tasks, versions } from '../src/tasks'
import { version } from '../package.json'
import { createHash } from 'node:crypto'
import { replayDriver } from './replay'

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
const execute = replayDriver(replay)

const config = {
  seed: Number(values.seed), repeats: Number(values.repeats ?? (values.breed ? 2 : 1)),
  maxRuns: Number(values['max-runs'] ?? (values.breed ? 64 : 12)), timeoutMs: Number(values['timeout-ms']),
}
console.log('오프라인 고정 응답 · 최대 ' + config.maxRuns + '회(재시도 포함) · 유료 호출 없음')
const { dir, progress, finish } = journal({ config, versions, replayHash })
const run = values.breed
  ? await breed(config, execute, progress)
  : await benchmark(tasks, { ...config, strategies: [...strategies] }, execute, progress)
const { markdown, incomplete } = 'search' in run ? experimentReport(run) : report(run)

writeFileSync(join(dir, 'records.json'), JSON.stringify({ versions, model: 'offline-replay', version, replayHash, ...run }, null, 2))
writeFileSync(join(dir, 'report.md'), markdown)
finish()
console.log(markdown)
console.log(dir)
if (incomplete) process.exitCode = 2
