import { experimentReport } from '../src/breed'
import { report } from '../src/benchmark'
import { evolutionReport } from '../src/evolve'

const file = process.argv[2]
if (!file) throw new Error('Usage: bun run report <records.json>')
const run = await Bun.file(file).json()
if (run.kind !== 'evolution' && run.model !== 'offline-replay') throw new Error('Unrecognized records')
const result = run.kind === 'evolution'
  ? evolutionReport(run, run.model === 'offline-replay')
  : 'search' in run ? experimentReport(run) : report(run)
process.stdout.write(result.markdown)
if (result.incomplete) process.exitCode = 2
