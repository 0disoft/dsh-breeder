import { digest } from './project-state'
import { caseList, projectCases } from './observations'

export type ProjectCheck = {
  hash: string; version?: string; rows: {
    task: string; strategy: string; passed: boolean; verified: boolean; reproduced: boolean; checks: boolean[]; requests: number
  }[]
}
export function validationPlan(root: string, key: string) {
  const rows = caseList(root,key)
  if (!rows.length) return undefined
  const discovery = projectCases(root,key,'discovery',rows)
  const screen = projectCases(root,key,'screen',rows)
  const holdout = projectCases(root,key,'holdout',rows)
  if (!holdout.length || !!discovery.length !== !!screen.length) throw Error('독립 검증이 필요하며 탐색과 중간 검증은 함께 등록하세요.')
  const tasks = [...screen,...holdout]
  const custom = rows.some(r => r.schema === 4)
  const hash = digest(JSON.stringify(custom ? ['virtual@1',rows,tasks] : ['harness-graders@1', tasks]))
  const focus = tasks.map(t => t.id)
  const sizes = tasks.map(t => 1 + (t.publicProbes?.length??0) + t.checks.length)
  const partitions = custom ? { discovery:discovery.length, screen:screen.length } : undefined
  return { tasks, discovery, screen, holdout, spec: { hash, focus, sizes, ...(partitions && {partitions}) } }
}
export type ProjectSpec = NonNullable<ReturnType<typeof validationPlan>>['spec']
export function verified(spec: ProjectSpec, check: ProjectCheck | undefined, current: string, candidate: string) {
  if (!check?.version || check.hash !== spec.hash || !spec.focus.length || check.rows.length !== spec.focus.length * 2) return false
  return spec.focus.every((task, i) => {
    const [before, after] = check.rows.slice(i * 2, i * 2 + 2)
    return before.task === task && after.task === task && before.strategy === current && after.strategy === candidate &&
      [before, after].every(row => row.checks.length === spec.sizes[i] && row.checks.every(v => typeof v === 'boolean') &&
        Number.isInteger(row.requests) && row.requests >= 1 && row.requests <= 8) &&
      after.passed === true && after.verified === true && after.reproduced === true && after.checks.every(Boolean)
  })
}
