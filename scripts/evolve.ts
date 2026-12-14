import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { version } from '../package.json'
import { discovery, holdout } from '../src/suite'
import { evolve, evolutionReport, type Propose } from '../src/evolve'
import type { TrialDriver } from '../src/benchmark'
import { active, digest, projectKey, readState, storage } from '../src/project-state'
import { deepSeek } from '../src/deepseek'

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    project: { type: 'string' },
    model: { type: 'string' },
    'approve-paid': { type: 'boolean' },
    budget: { type: 'string', default: '21' },
    seed: { type: 'string', default: '42' },
  },
})
const offline = values.model === undefined
const budget = Number(values.budget)
const seed = Number(values.seed)
const project = values.project ? readState(storage(offline), projectKey(values.project)) : null
const current = project ? active(project) : undefined
const limit = discovery.length * 2 + budget * 2 + holdout.length * (project ? 5 : 4)
const timeoutMs = offline ? 10000 : 30000
let execute: TrialDriver
let propose: Propose
if (offline) {
  if (values['approve-paid']) throw new Error('Specify --model for paid requests')
  const fixture = await import('./evolution-fixture')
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
const run = await evolve({ seed, budget, timeoutMs, current }, execute, propose)
const output = evolutionReport(run, offline)
const dir = join(import.meta.dir, '../.cache/benchmarks', new Date().toISOString().replaceAll(':', '-'))
mkdirSync(dir, { recursive: true })
const records = { kind: 'evolution', project: project?.key, model: values.model ?? 'offline-replay', version, ...run }
const evidence = JSON.stringify(records, null, 2)
writeFileSync(join(dir, 'records.json'), evidence)
if (project && !offline && output.recommended) {
  const receipts = join(storage(false), 'receipts', project.key)
  mkdirSync(receipts, { recursive: true, mode: 0o700 })
  writeFileSync(join(receipts, digest(evidence)), '', { mode: 0o600 })
}
writeFileSync(join(dir, 'report.md'), output.markdown)
console.log(output.markdown)
console.log(dir)
if (output.incomplete) process.exitCode = 2
