import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { version } from '../package.json'
import { suiteFor } from '../src/suite'
import { journal } from './journal'
import { versions } from '../src/tasks'
import { requestPlan, evolve, evolutionReport, type Propose } from '../src/evolve'
import type { TrialDriver } from '../src/benchmark'
import { active, digest, projectKey, readState, storage } from '../src/project-state'
import { deepSeek } from '../src/deepseek'

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    project: { type: 'string' },
    model: { type: 'string' },
    'approve-paid': { type: 'boolean' },
    budget: { type: 'string' },
    suite: { type: 'string', default: 'smoke' },
    'validation-repeats': { type: 'string', default: '1' },
    'retry-reserve': { type: 'string', default: '1' },
    seed: { type: 'string', default: '42' },
  },
})
const offline = values.model === undefined
const suite = values.suite
if (suite !== 'smoke' && suite !== 'standard' && suite !== 'repair') throw Error('Use --suite smoke, standard or repair')
const { discovery } = suiteFor(suite)
const budget = Number(values.budget ?? (discovery.length + 1) * 3)
const retryReserve = Number(values['retry-reserve'])
const seed = Number(values.seed)
const project = values.project ? readState(storage(offline), projectKey(values.project)) : null
const current = project ? active(project) : undefined
const validationRepeats = Number(values['validation-repeats'])
const timeoutMs = offline ? 10000 : 30000
const options = { seed, budget, timeoutMs, current, suite, retryReserve, validationRepeats } as const
const { limit } = requestPlan(options)
let execute: TrialDriver
let propose: Propose
if (offline) {
  if (values['approve-paid']) throw new Error('Specify --model for paid requests')
  const fixture = await import('../tests/fixtures/evolution-fixture')
  execute = fixture.execute
  propose = fixture.propose
  console.log('오프라인 고정 응답 · 유료 호출 없음')
} else {
  console.log('DeepSeek API · 최대 ' + limit + '회 · 응답당 최대 256토큰 · 입력에 따라 비용 변동')
  if (!values['approve-paid']) {
    console.error('유료 실행에는 --approve-paid가 필요합니다. 요청을 보내지 않았습니다.')
    process.exit(1)
  }
  const client = deepSeek(values.model!, process.env.DEEPSEEK_API_KEY, timeoutMs)
  execute = client.execute
  propose = client.propose
}
const { dir, progress, finish } = journal({ ...options, limit, versions })
const run = await evolve(options, execute, propose, progress)
const output = evolutionReport(run, offline)

const records = { versions, kind: 'evolution', project: project?.key, model: values.model ?? 'offline-replay', version, ...run }
const evidence = JSON.stringify(records, null, 2)
writeFileSync(join(dir, 'records.json'), evidence)
if (project && !offline && output.recommended) {
  const receipts = join(storage(false), 'receipts', project.key)
  mkdirSync(receipts, { recursive: true, mode: 0o700 })
  writeFileSync(join(receipts, digest(evidence)), '', { mode: 0o600 })
}
writeFileSync(join(dir, 'report.md'), output.markdown)
finish()
console.log(output.markdown)
console.log(dir)
if (output.incomplete) process.exitCode = 2
