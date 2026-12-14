import { experimentReport } from '../src/breed'
import { report } from '../src/benchmark'

const file = process.argv[2]
if (!file) throw new Error('Usage: bun run report <records.json>')
const run = await Bun.file(file).json()
if (run.model !== 'offline-replay') throw new Error('Expected offline replay records')
const result = 'search' in run ? experimentReport(run) : report(run)
process.stdout.write(result.markdown)
if (result.incomplete) process.exitCode = 2
