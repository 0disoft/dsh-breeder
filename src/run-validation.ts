import { strategies, strategyDefinition } from './strategy'
import { digest } from './project-state'
import { present, taskDefinition, type EvaluationTask, versions } from './tasks'
import type { Run, Strategy } from './benchmark'

export function verifyRun(run: Run, tasks: EvaluationTask[], expected: Strategy[]) {
  if (JSON.stringify(run.versions) !== JSON.stringify(versions)) throw Error('이전 평가 기록은 보고서로만 열 수 있습니다.')
  const hashes = new Map(tasks.map(task => [task.id, digest(taskDefinition(task))]))
  const presentations = Array.from({ length: run.config.repeats }, (_, i) => present(tasks, run.config.seed, i + 1))
  if (run.stopped || (!run.pruned && run.planned !== tasks.length * expected.length * run.config.repeats) ||
      run.config.strategies.join(',') !== expected.join(',')) throw new Error('실험 구성이 다릅니다.')
  for (const row of run.records) {
    const attemptId = digest(JSON.stringify([run.config.phase, row.taskHash, row.presentationHash, row.strategy, row.repeat, row.attempt]))
    if (row.attemptId !== attemptId || !expected.includes(row.strategy) || !Object.hasOwn(strategies, row.strategy) ||
        row.strategyHash !== digest(strategyDefinition(row.strategy)) || !hashes.has(row.id) ||
        row.taskHash !== hashes.get(row.id) || row.presentationHash !== digest(presentations[row.repeat - 1].get(row.id)!.input)) {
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
