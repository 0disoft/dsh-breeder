import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { strategies } from './index'
import { evolutionReport, type Evolution } from './evolve'
import { active, commitState, digest, readState, type State } from './project-state'
import { discovery, holdout } from './suite'
import { describeTask } from './tasks'
import type { Run, Strategy } from './benchmark'

type Evidence = Evolution & { kind: string; model: string; project?: string }

function verifyRun(run: Run, tasks: typeof discovery, expected: Strategy[]) {
  const hashes = new Map(tasks.map(task => [task.id, digest(JSON.stringify([describeTask(task), task.checks]))]))
  if (run.stopped || run.config.repeats !== 1 || run.planned !== tasks.length * expected.length ||
      run.config.strategies.join(',') !== expected.join(',')) throw new Error('실험 구성이 다릅니다.')
  for (const row of run.records) {
    if (!expected.includes(row.strategy) || !Object.hasOwn(strategies, row.strategy) ||
        row.strategyHash !== digest(strategies[row.strategy]) || !hashes.has(row.id) ||
        row.taskHash !== hashes.get(row.id) || row.repeat !== 1) {
      throw new Error('시험한 과제 또는 전략의 해시가 일치하지 않습니다.')
    }
    if (row.status === 'pass') {
      const task = tasks.find(task => task.id === row.id)!
      if (row.checks.length !== task.checks.length || row.checks.some((c, i) => !c.passed || c.name !== task.checks[i][0])) {
        throw new Error('통과 검사 기록이 불완전합니다.')
      }
    }
  }
}

export function review(root: string, key: string, demo: boolean, source: string) {
  const before = readState(root, key)
  const current = active(before)
  const evidence = digest(source)
  const run: Evidence = JSON.parse(source)
  if (run.kind !== 'evolution' || (run.model === 'offline-replay') !== demo) {
    throw new Error('기록 종류 또는 실행 모드가 맞지 않습니다. 고정 응답은 --demo 전용입니다.')
  }
  if (run.project !== undefined && run.project !== key) throw new Error('다른 프로젝트의 기록입니다.')
  if (!demo && (run.project !== key || !existsSync(join(root, 'receipts', key, evidence)))) {
    throw new Error('이 프로젝트에서 생성한 원본 검증 기록이 필요합니다.')
  }
  if (current !== (run.options.current ?? 'baseline')) throw new Error('현재 전략이 바뀌었습니다. 다시 검증하세요.')
  const { recommended, decision } = evolutionReport(run, demo)
  const validation = run.validation
  if (!run.guided || !run.random || !validation || !recommended) throw new Error('적용 불가: ' + decision)
  verifyRun(run.initial, discovery, ['baseline', 'combined'])
  for (const arm of [run.guided, run.random]) {
    for (const step of arm.generations) verifyRun(step.run, discovery, [step.candidate.id])
  }
  const finalists = new Set<Strategy>(['baseline', 'combined', run.guided.best, run.random.best, current])
  verifyRun(validation, holdout, [...finalists])
  const counts = [current, recommended].map(id =>
    validation.records.filter(row => row.strategy === id && row.status === 'pass').length)
  const hash = digest(strategies[recommended])
  const approval = digest(JSON.stringify(['apply', demo, before, evidence, recommended, hash]))
  return { before, current, recommended, counts, hash, evidence, approval }
}

export function approve(root: string, key: string, demo: boolean, source: string, approval: string) {
  const plan = review(root, key, demo, source)
  if (approval !== plan.approval) throw new Error('승인 코드가 일치하지 않습니다. 다시 비교하세요.')
  const next = { id: plan.recommended, hash: plan.hash, evidence: plan.evidence, approvedAt: new Date().toISOString() }
  return commitState(root, plan.before, [...plan.before.stack, next])
}

export function rollbackPlan(before: State, demo: boolean) {
  if (!before.stack.length) throw new Error('복구할 이전 전략이 없습니다.')
  const stack = before.stack.slice(0, -1)
  const target = active({ ...before, stack })
  return { stack, target, approval: digest(JSON.stringify(['rollback', demo, before, target])) }
}

export function rollback(root: string, key: string, demo: boolean, approval: string) {
  const before = readState(root, key)
  const plan = rollbackPlan(before, demo)
  if (approval !== plan.approval) throw new Error('복구 승인 코드가 일치하지 않습니다.')
  return commitState(root, before, plan.stack)
}
