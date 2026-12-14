import { migrate } from '../src/migrate'
import { runDir } from './catalog'
import { join } from 'node:path'
import { recordFailure } from '../src/observations'
import { readFileSync, realpathSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { active, projectKey, readState, storage } from '../src/project-state'
import { approve, review, rollback, rollbackPlan } from '../src/project'
import { strategies } from '../src/index'


function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: {
      type: { type: 'string' }, project: { type: 'string' }, run: { type: 'string' }, records: { type: 'string' },
      task: { type: 'string' }, input: { type: 'string' }, expected: { type: 'string' },
      approve: { type: 'string' }, demo: { type: 'boolean', default: false },
    },
  })
  const [action] = positionals
  if (positionals.length !== 1 || !values.project || !['migrate', 'failure', 'status', 'compare', 'apply', 'rollback'].includes(action)) {
    throw new Error('bun run project <migrate|failure|status|compare|apply|rollback> --project <폴더> [--records <파일>] [--demo] [--approve <승인 코드>]')
  }
  const project = realpathSync.native(values.project)
  const key = projectKey(project, values.type)
  const demo = values.demo
  const root = storage(demo)
  const state = readState(root, key)
  console.log(demo ? '연습용 · 실제 설정과 분리' : '프로젝트 설정', project, '· 변경 번호', state.revision)
  if (action === 'migrate') {
    console.log(migrate(root, key, values.approve))
    return
  }
  if (action === 'failure') {
    if (!values.input?.trim() || !values.expected?.trim()) throw Error('Specify --input and --expected')
    const entry = recordFailure(root, key, values.task ?? '', Number(values.input), Number(values.expected), values.approve)
    console.log(entry.record, values.approve ? '저장 완료' : '저장하려면 --approve ' + entry.approval)
    return
  }
  if (action === 'status') {
    for (const item of state.history ?? []) console.log(item.approvedAt, item.kind, item.id, item.deployment)
    console.log('현재 전략:', active(state))
    return
  }
  if (action === 'rollback') {
    const plan = rollbackPlan(state, demo)
    if (!values.approve) {
      console.log('복구 대상:', plan.target, strategies[plan.target])
      console.log('복구하려면 같은 명령 뒤에 추가: --approve', plan.approval)
      return
    }
    console.log('복구 완료:', active(rollback(root, key, demo, values.approve)))
    return
  }
  if (values.run) values.records = join(runDir(values.run), 'records.json')
  if (!values.records) throw new Error('--records <records.json>이 필요합니다.')
  const source = readFileSync(values.records, 'utf8')
  if (action === 'compare') {
    const plan = review(root, key, demo, source)
    console.log('기본 검증 과제 통과 수 (프로젝트 소스는 평가하지 않음)')
    console.log('현재:', plan.current, plan.counts[0] + '/' + plan.total, strategies[plan.current])
    console.log('후보:', plan.recommended, plan.counts[1] + '/' + plan.total, strategies[plan.recommended])
    console.log('전략 SHA-256:', plan.hash)
    console.log('적용하려면 compare를 apply로 바꾸고 추가: --approve', plan.approval)
    return
  }
  if (!values.approve) throw new Error('먼저 compare로 승인 코드를 확인하세요.')
  console.log('적용 완료:', active(approve(root, key, demo, source, values.approve)))
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : '프로젝트 설정 실패')
  process.exitCode = 1
}
