import {flashRoute} from '../src/flash-model'
import { projectCases } from '../src/observations'
import { storage, projectKey } from '../src/project-state'
import { checkIsolation, runHarness } from './harness-runner'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { projects, codeTasks, harnessTasks } from '../src/code-tasks'
import { strategies } from '../src/index'

const { values } = parseArgs({ args: process.argv.slice(2), options: {
  project: { type: 'string' }, type: { type: 'string' }, 'demo-cases': { type: 'boolean' },
  concurrency: { type: 'string', default: '1' },
  doctor: { type: 'boolean' }, model: { type: 'string' }, 'approve-sources': { type: 'boolean' }, 'approve-paid': { type: 'boolean' },
  task: { type: 'string', default: 'pages' }, strategy: { type: 'string', default: 'full' },
} })
const { model, doctor, strategy } = values
const concurrency = Number(values.concurrency)
if (![1, 2].includes(concurrency) || (model && concurrency > 1)) throw Error('Concurrency: 1 or 2 (offline only)')
if (doctor && (model !== undefined || values['approve-paid'])) throw Error('Doctor is offline only')
if (!Object.hasOwn(strategies, strategy) || strategy === 'baseline') throw Error('Choose a non-baseline strategy')
if (model && values['demo-cases']) throw Error('Demo cases are offline only')
if ((values.type || values['demo-cases']) && !values.project) throw Error('--project required')
const tasks = values.project ? projectCases(storage(!!values['demo-cases']), projectKey(values.project, values.type)) : values.task === 'all' ? codeTasks : values.task === 'projects' ? projects : harnessTasks.filter(t => t.id === values.task)
if (values.project && !tasks.length) throw Error('No approved cases for this project and task type')
if (!tasks.length) throw Error('Unknown task: ' + harnessTasks.map(t => t.id).join(', '))
if (model !== undefined) {
  if (!flashRoute(model)) throw Error('DeepSeek V4.1 Flash 1214 only')
  console.log('DeepSeek API 최대 ' + 16 * tasks.length + '회, 응답당 1024토큰 이하')
  if (values.project && !values['approve-sources']) throw Error('프로젝트 파일 전송에는 --approve-sources가 필요합니다.')
  if (!values['approve-paid'] || !process.env.DEEPSEEK_API_KEY) throw Error('Requires --approve-paid and DEEPSEEK_API_KEY')
} else if (values['approve-paid']) throw Error('Missing --model')

await checkIsolation()
console.log('QuickJS WASM 정상 · ' + (model ? '실제 모델' : '고정 응답 · 유료 호출 없음'))
const { rows, version } = await runHarness(tasks, doctor ? [strategy] : ['baseline', strategy], model, concurrency)
if (!doctor) {
  const root = join(import.meta.dir, '../.cache/harness')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'run-'))
  const summary = ['baseline', strategy].map(id => ({ strategy: id, passed: rows.filter(r => r.strategy === id && r.passed).length, total: tasks.length }))
  writeFileSync(join(dir, 'records.json'), JSON.stringify({ version, offline: !model, summary, rows }, null, 2))
  console.table(summary)
  console.log(dir)
}
