import { caseDigest, modelKey } from './library'
import { nativeEndpoint } from './experiment-plan'
import { validationPlan } from './project-validation'
import { verifyRun } from './run-validation'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { strategies } from './index'
import { assessEvolution, type Evolution } from './evolve'
import { active, commitState, deployment, digest, readState, type State } from './project-state'
import { suiteFor } from './suite'

type Evidence = Evolution & { verifiedAt?: string; roles?: {worker:{endpoint:string}}; runId: string; deployment: string; revision: number; kind: string; model: string; project?: string }

export function review(root: string, key: string, demo: boolean, source: string) {
  const before = readState(root, key)
  const current = active(before)
  const evidence = digest(source)
  const run: Evidence = JSON.parse(source)
  if (run.kind !== 'evolution' || (run.model === 'offline-replay') !== demo) {
    throw new Error('기록 종류 또는 실행 모드가 맞지 않습니다. 고정 응답은 --demo 전용입니다.')
  }
  if (!run.runId || run.deployment !== deployment(before) || run.revision !== before.revision) throw Error('배포가 다르거나 이전 형식입니다. 다시 실험하세요.')
  if (run.project !== key) throw new Error('다른 프로젝트의 기록입니다.')
  if (!demo && (run.project !== key || !existsSync(join(root, 'receipts', key, evidence)))) {
    throw new Error('이 프로젝트에서 생성한 원본 검증 기록이 필요합니다.')
  }
  if (current !== (run.options.current ?? 'baseline')) throw new Error('현재 전략이 바뀌었습니다. 다시 검증하세요.')
  const spec = validationPlan(root, key)?.spec
  if (JSON.stringify(spec) !== JSON.stringify(run.options.projectSpec)) throw Error('프로젝트 사례가 다릅니다. 다시 실험하세요.')
  const { discovery, holdout } = suiteFor(run.options.suite)
  const { recommended, outcome, confidence } = assessEvolution({...run,options:{...run.options,replay:demo}})
  if (!demo && confidence !== 'verified') throw Error('적용 불가: ' + confidence)
  const validation = run.validation
  if (!run.guided || !run.random || !validation || !recommended) throw new Error('적용 불가: ' + outcome)
  if (run.initial.pruned || validation.pruned) throw Error('Incomplete validation')
  verifyRun(run.initial, discovery, ['baseline', 'combined'])
  for (const arm of [run.guided, run.random]) {
    for (const step of arm.generations) verifyRun(step.run, discovery, [step.candidate.id])
  }
  // assessEvolution has reconstructed and checked the exact ordered candidate lists.
  for (const stage of [run.screen, run.ablation]) {
    if (stage) verifyRun(stage, discovery, stage.config.strategies)
  }
  verifyRun(validation, holdout, validation.config.strategies)
  const counts = [current, recommended].map(id =>
    validation.records.filter(row => row.strategy === id && row.status === 'pass').length)
  const hash = digest(strategies[recommended])
  const approval = digest(JSON.stringify(['apply-v1', demo, before, evidence, recommended, hash]))
  const endpoint = run.roles?.worker.endpoint
  const provider = demo ? 'offline' : endpoint === nativeEndpoint ? 'deepseek' : endpoint ? 'api-' + digest(endpoint).slice(0,16) : undefined
  const model = modelKey(run.model, provider) ?? 'unknown'
  const metadata = { model, scope:key, goal:run.options.goal ?? 'accuracy', versions:validation.versions,
    verifiedAt:run.verifiedAt ?? '', cases:caseDigest(root,key) }
  return { before, current, recommended, metadata, counts, total: holdout.length * validation.config.repeats, hash, evidence, approval }
}

export function approve(root: string, key: string, demo: boolean, source: string, approval: string) {
  const plan = review(root, key, demo, source)
  if (approval !== plan.approval) throw new Error('승인 코드가 일치하지 않습니다. 다시 비교하세요.')
  const next = { instruction: strategies[plan.recommended], id: plan.recommended, hash: plan.hash, evidence: plan.evidence, approvedAt: new Date().toISOString() }
  const library = [...plan.before.library ?? [], {...next,...plan.metadata}]
  return commitState(root, plan.before, [...plan.before.stack, next], false, {library, policies:plan.before.policies ?? [], kind:'apply'})
}

export function rollbackPlan(before: State, demo: boolean) {
  if (!before.stack.length) throw new Error('복구할 이전 전략이 없습니다.')
  const stack = before.stack.slice(0, -1)
  const target = active({ ...before, stack })
  const describe = (item?: State['stack'][number]) => ({
    strategy: item?.id ?? 'baseline',
    model: item && before.library?.find(entry => entry.evidence === item.evidence)?.model,
  })
  const preview = { current: describe(before.stack.at(-1)), next: describe(stack.at(-1)), policies: before.policies ?? [] }
  return { stack, target, preview, approval: digest(JSON.stringify(['rollback-v1', demo, before, target])) }
}

export function rollback(root: string, key: string, demo: boolean, approval: string) {
  const before = readState(root, key)
  const plan = rollbackPlan(before, demo)
  if (approval !== plan.approval) throw new Error('복구 승인 코드가 일치하지 않습니다.')
  return commitState(root, before, plan.stack, false, {library:before.library ?? [], policies:[], kind:'rollback'})
}
