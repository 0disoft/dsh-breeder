import { checkpoint } from './checkpoint'
import { existsSync, unlinkSync } from 'node:fs'
import { Spending } from '../src/spending'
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
    resume: { type: 'string' }, 'pause-after': { type: 'string' },
    type: { type: 'string' },
    project: { type: 'string' },
    model: { type: 'string' },
    'approve-paid': { type: 'boolean' },
    'max-requests': { type: 'string' }, 'max-tokens': { type: 'string' }, 'max-cost': { type: 'string' },
    'input-price': { type: 'string' }, 'output-price': { type: 'string' },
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
if (values.type !== undefined && !values.project) throw Error('--type requires --project')
const project = values.project ? readState(storage(offline), projectKey(values.project, values.type)) : null
const current = project ? active(project) : undefined
const validationRepeats = Number(values['validation-repeats'])
const timeoutMs = offline ? 10000 : 30000
const options = { seed, budget, timeoutMs, current, suite, retryReserve, validationRepeats } as const
const { limit } = requestPlan(options)
const optional = (v?: string) => v === undefined ? undefined : Number(v)
const spending = new Spending({ requests: optional(values['max-requests']) ?? limit, tokens: optional(values['max-tokens']),
  cost: optional(values['max-cost']), inputPrice: optional(values['input-price']), outputPrice: optional(values['output-price']) })
let execute: TrialDriver
let propose: Propose
if (offline) {
  if (values['approve-paid']) throw new Error('Specify --model for paid requests')
  const fixture = await import('../tests/fixtures/evolution-fixture')
  execute = request => { spending.reserve(0, 0); return fixture.execute(request) }
  propose = feedback => { spending.reserve(0, 0); return fixture.propose(feedback) }
  console.log('오프라인 고정 응답 · 유료 호출 없음')
} else {
  console.log('DeepSeek API · 최대 ' + Math.min(limit, spending.limits.requests) + '회 · 응답당 최대 256토큰 · 입력에 따라 비용 변동')
  if (!values['approve-paid']) {
    console.error('유료 실행에는 --approve-paid가 필요합니다. 요청을 보내지 않았습니다.')
    process.exit(1)
  }
  const client = deepSeek(values.model!, process.env.DEEPSEEK_API_KEY, timeoutMs, fetch, spending)
  execute = client.execute
  propose = client.propose
}
const metadata = { ...options, versions, version, project: project?.key, revision: project?.revision, model: values.model, limits: spending.limits }
const resume = values.resume
if (resume !== undefined && !/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(resume)) throw Error('Invalid run ID')
const pause = optional(values['pause-after'])
if (pause !== undefined && (!Number.isSafeInteger(pause) || pause < 1)) throw Error('Invalid pause point')
const fresh = resume ? null : journal(metadata)
const dir = fresh?.dir ?? join(import.meta.dir, '../.cache/benchmarks', resume!)
if (resume && !existsSync(join(dir, 'checkpoint.json'))) throw Error('Missing checkpoint')
const session = checkpoint(dir, metadata, spending, offline)
if (resume) console.log('재개:', dir, '누적 요청:', spending.requests)
let completed = 0
const run = await evolve(options, session.driver(execute), session.proposer(propose), row => {
  session.progress(row)
  fresh?.progress(row)
  if (row.status !== 'error' && ++completed === pause) {
    console.log('일시 중지:', dir)
    process.exit(0)
  }
})
const output = evolutionReport(run, offline)

const records = { spending, versions, kind: 'evolution', project: project?.key, model: values.model ?? 'offline-replay', version, ...run }
const evidence = JSON.stringify(records, null, 2)
writeFileSync(join(dir, 'records.json'), evidence)
if (project && !offline && !resume && output.recommended) {
  const receipts = join(storage(false), 'receipts', project.key)
  mkdirSync(receipts, { recursive: true, mode: 0o700 })
  writeFileSync(join(receipts, digest(evidence)), '', { mode: 0o600 })
}
writeFileSync(join(dir, 'report.md'), output.markdown)
if (fresh) fresh.finish()
else if (existsSync(join(dir, 'partial.jsonl'))) unlinkSync(join(dir, 'partial.jsonl'))
if (existsSync(join(dir, 'checkpoint.json'))) unlinkSync(join(dir, 'checkpoint.json'))
console.log('누적 요청:', spending.requests, '토큰:', spending.tokens, '예상 USD:', spending.cost)
console.log(output.markdown)
console.log(dir)
if (output.incomplete) process.exitCode = 2
