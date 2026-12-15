import { replayCache, replayEnvironment } from './replay-cache'
import { validationPlan } from '../src/project-validation'
import { checkIsolation, runHarness } from './harness-runner'
import { basename, join } from 'node:path'
import { catalog, experiments, runDir } from './catalog'
import { checkpoint } from './checkpoint'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { experimentPlan } from '../src/experiment-plan'
import { parseArgs } from 'node:util'
import { version } from '../package.json'
import { journal } from './journal'
import { versions } from '../src/tasks'
import { assessEvolution, evolve, evolutionReport, type Propose } from '../src/evolve'
import type { TrialDriver } from '../src/benchmark'
import { active, deployment, digest, projectKey, readState, storage } from '../src/project-state'
import { deepSeek } from '../src/deepseek'

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    resume: { type: 'string' }, 'pause-after': { type: 'string' },
    type: { type: 'string' },
    project: { type: 'string' },
    model: { type: 'string' }, optimizer: { type: 'string' }, judge: { type: 'string' },
    'plan-id': { type: 'string' },
    'approve-sources': { type: 'boolean' }, 'approve-paid': { type: 'boolean' },
    'max-requests': { type: 'string' }, 'max-tokens': { type: 'string' }, 'max-cost': { type: 'string' },
    'optimizer-input-price': {type:'string'}, 'optimizer-output-price': {type:'string'},
    'judge-input-price': {type:'string'}, 'judge-output-price': {type:'string'},
    'harness-input-price': {type:'string'}, 'harness-output-price': {type:'string'},
    'input-price': { type: 'string' }, 'output-price': { type: 'string' },
    portfolio: { type: 'string' }, adaptive: { type: 'string' }, concurrency: { type: 'string' }, budget: { type: 'string' },
    goal: { type: 'string' }, rules: { type: 'string' },
    suite: { type: 'string', default: 'smoke' },
    'validation-repeats': { type: 'string', default: '1' },
    'retry-reserve': { type: 'string', default: '1' },
    seed: { type: 'string', default: '42' },
  },
})
const offline = values.model === undefined
if (values.type !== undefined && !values.project) throw Error('--type requires --project')
const project = values.project ? readState(storage(offline), projectKey(values.project, values.type)) : null
const current = project ? active(project) : undefined
const plan = project ? validationPlan(storage(offline), project.key) : undefined
const { options, roles, spending, limit, signature } = experimentPlan(values, current, plan?.spec, project)
if (values['plan-id'] && values['plan-id'] !== signature) throw Error('실험 조건이 변경됐습니다.')
let judge: ReturnType<typeof deepSeek>['judge'] | undefined
let cache: ReturnType<typeof replayCache> | undefined
let execute: TrialDriver
let propose: Propose
if (offline) {
  if (values['approve-paid']) throw new Error('Specify --model for paid requests')
  const fixture = await import('../tests/fixtures/evolution-fixture')
  mkdirSync(experiments,{recursive:true,mode:0o700})
  cache = replayCache(join(experiments,'replay.sqlite'),replayEnvironment(),request => {
    spending.reserve(0,0)
    return fixture.execute(request)
  })
  execute = cache.driver
  propose = feedback => { spending.reserve(0, 0); return fixture.propose(feedback) }
  console.log('오프라인 고정 응답 · 유료 호출 없음')
} else {
  console.log('API · 최대 ' + Math.min(limit, spending.limits.requests) + '회 · 일반 응답 256토큰, 하네스 응답 1024토큰 상한')
  console.log('승인할 계획: --plan-id', signature)
  if (!values['approve-paid'] || !values['plan-id']) {
    console.error('유료 실행에는 --approve-paid가 필요합니다. 요청을 보내지 않았습니다.')
    process.exit(1)
  }
  if (plan?.spec.partitions && !values['approve-sources']) throw Error('가상 프로젝트 파일 전송에는 --approve-sources가 필요합니다.')
  if (!roles) throw Error('작업 모델이 필요합니다.')
  const client = (role: typeof roles.worker) => deepSeek(role.model, process.env[role.credential], options.timeoutMs, fetch, spending, role.endpoint)
  const worker = client(roles.worker)
  execute = worker.execute
  propose = roles.optimizer === roles.worker ? worker.propose : client(roles.optimizer).propose
  if (roles.judge) judge = client(roles.judge).judge
}
if (plan) await checkIsolation()
const metadata = { deployment: project && deployment(project), ...options, signature, versions, version, project: project?.key, revision: project?.revision, model: values.model, limits: spending.limits }
const resume = values.resume
if (resume !== undefined && !/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(resume)) throw Error('Invalid run ID')
const pause = values['pause-after'] === undefined ? undefined : Number(values['pause-after'])
if (pause !== undefined && (!Number.isSafeInteger(pause) || pause < 1)) throw Error('Invalid pause point')
if (pause && options.concurrency !== 1) throw Error('일시 중지는 동시 실행 1에서만 지원합니다.')
const fresh = resume ? null : journal(metadata, experiments)
const dir = fresh?.dir ?? runDir(resume!)
if (resume && !existsSync(join(dir, 'checkpoint.json'))) throw Error('Missing checkpoint')
const lock = join(dir, 'running.lock')
writeFileSync(lock, String(process.pid), { flag: 'wx' })
process.on('exit', () => { if (existsSync(lock)) unlinkSync(lock) })
const session = checkpoint(dir, metadata, spending, offline)
if (resume) console.log('재개:', dir, '누적 요청:', spending.requests)
async function evaluate(tasks: NonNullable<typeof plan>['tasks'], ids: string[]) {
  if (offline && spending.requests + 8 * ids.length * tasks.length > spending.limits.requests) throw Error('하네스 검증 요청 예산이 부족합니다.')
  const result = await runHarness(tasks, ids, values.model, offline ? 2 : 1, roles ? spending : undefined)
  if (offline) spending.requests += result.rows.reduce((sum,row) => sum + row.requests,0)
  return result
}
const discovery = plan?.discovery.length && current ? await session.discovery(async () => {
  const {rows,version} = await evaluate(plan.discovery,[current])
  const failures = { reproduce:0, verify:0, checks:0 }
  for (const row of rows) {
    if (!row.reproduced) failures.reproduce++
    if (!row.verified) failures.verify++
    if (!row.passed) failures.checks++
  }
  return {version,failures}
}) : undefined
let completed = 0
const run = await evolve(options, session.driver(execute), session.proposer(feedback => propose({...feedback, projectFailures:discovery?.failures})), row => {
  session.progress(row)
  fresh?.progress(row)
  if (row.status !== 'error' && ++completed === pause) {
    console.log('일시 중지:', dir)
    process.exit(0)
  }
})
cache?.close()
session.verify()
if (plan && current) {
  const { recommended } = assessEvolution({ ...run, options: { ...options, projectSpec: undefined } })
  if (recommended) {
    session.markPending()
    const rows = []
    let version = discovery?.version
    for (const tasks of [plan.screen,plan.holdout]) {
      if (!tasks.length) continue
      const result = await evaluate(tasks,[current,recommended])
      if ((version && version !== result.version) || (roles && !result.version?.endsWith('/' + run.initial.records.find(r => r.host)?.host?.replace('deepseek-api:', '')))) throw Error('하네스 모델 불일치')
      version = result.version
      rows.push(...result.rows)
      if (result.rows.some(row => row.strategy === recommended && !(row.passed && row.reproduced && row.verified))) break
    }
    run.projectCheck = { rows, version, hash: plan.spec.hash }
  }
}
const review = roles && judge && run.validation && !evolutionReport(run, offline).incomplete
  ? await session.advisory(() => judge!({ current: current ?? 'baseline', repeats: run.validation!.config.repeats,
      results: run.validation!.config.strategies.map(strategy => ({ strategy, passed: run.validation!.records.filter(r => r.strategy === strategy && r.status === 'pass').length })),
      problems: run.validation!.planned / run.validation!.config.strategies.length })) : undefined

const records = { discovery, verifiedAt: new Date().toISOString(), runId: basename(dir), deployment: metadata.deployment, revision: metadata.revision, signature, spending, roles, review, versions, kind: 'evolution', project: project?.key, model: values.model ?? 'offline-replay', version, ...run }
const output = evolutionReport(records, offline)
const evidence = JSON.stringify(records, null, 2)
writeFileSync(join(dir, 'records.json'), evidence)
if (project && !offline && output.recommended) {
  const receipts = join(storage(false), 'receipts', project.key)
  mkdirSync(receipts, { recursive: true, mode: 0o700 })
  writeFileSync(join(receipts, digest(evidence)), '', { mode: 0o600 })
}
writeFileSync(join(dir, 'report.md'), output.markdown)
if (project) {
  const index = catalog()
  index.add(basename(dir), project.key, offline, spending)
  index.close()
}
if (existsSync(join(dir, 'events.jsonl'))) unlinkSync(join(dir, 'events.jsonl'))
if (fresh) fresh.finish()
else if (existsSync(join(dir, 'partial.jsonl'))) unlinkSync(join(dir, 'partial.jsonl'))
if (existsSync(join(dir, 'checkpoint.json'))) unlinkSync(join(dir, 'checkpoint.json'))
console.log('누적 요청:', spending.requests, '예약 포함 토큰:', spending.tokens, '예상 USD:', offline ? 0 : Object.values(spending.ledger).some(row => row.unknown || row.usd === null) ? '미확정' : spending.cost)
console.log(output.markdown)
console.log(dir)
if (output.incomplete) process.exitCode = 2
