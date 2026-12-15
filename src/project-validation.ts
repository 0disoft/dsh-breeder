import { digest } from './project-state'
import { projectCases } from './observations'

export type ProjectCheck = {
  hash: string; version?: string; rows: {
    task: string; strategy: string; passed: boolean; verified: boolean; reproduced: boolean; checks: boolean[]; requests: number
  }[]
}
export function validationPlan(root: string, key: string) {
  const tasks = projectCases(root, key)
  if (!tasks.length) return undefined
  const hash = digest(JSON.stringify(['harness-graders@1', tasks]))
  // Only public task categories go to the proposer. Keep every extra input private.
  const focus = tasks.map(t => t.id)
  const sizes = tasks.map(t => 1 + t.checks.length)
  return { tasks, spec: { hash, focus, sizes } }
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
