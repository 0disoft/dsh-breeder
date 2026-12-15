import type { Objective } from './objective'
import type { Run, Strategy } from './benchmark'
import { validationMetrics, successes } from './evaluation'
import { documentFor, editsFor, type Choice } from './strategy'
import { measure, failureGroups } from './population'

type Score = ReturnType<typeof validationMetrics>[number]

// Offline timings are fixture overhead, not model performance.
export function shortlist(scores: Score[], replay: boolean, limit: number, options: Objective = {}) {
  const pool = scores.filter(a => a.passed && !scores.some(b => {
    if (b.passed < a.passed || (b.passAll ?? 0) < (a.passAll ?? 0)) return false
    const better = b.passed > a.passed || (b.passAll ?? 0) > (a.passAll ?? 0)
    if (replay) return better
    if (options.goal === 'cost' && (b.usdPerPass === null || a.usdPerPass === null || b.usdPerPass > a.usdPerPass)) return false
    if (a.tokensPerPass === null || b.tokensPerPass === null) return false
    return b.tokensPerPass <= a.tokensPerPass && b.p95 <= a.p95 &&
      (better || b.tokensPerPass < a.tokensPerPass || b.p95 < a.p95)
  }))
  const leaders: Record<string, Strategy> = {}
  function best(label: string, metric: (score: Score) => number | null) {
    const ranked = pool.filter(s => metric(s) !== null).sort((a,b) => metric(b)! - metric(a)! || b.passed - a.passed)
    if (ranked.length) leaders[label] = ranked[0].strategy
  }
  best('정확도', s => s.passed)
  best('반복 안정성', s => s.passAll)
  if (!replay) {
    if (options.goal === 'cost') best('비용', s => s.usdPerPass === null ? null : -s.usdPerPass)
    best('성공당 토큰', s => s.tokensPerPass === null ? null : -s.tokensPerPass)
    best('지연 시간', s => -s.p95)
    // Equal weight for each objective, using ranks to avoid mixing units.
    best('균형', s => s.tokensPerPass === null ? null : -pool.reduce((sum, other) => sum +
      Number(other.passed > s.passed) + Number((other.passAll ?? 0) > (s.passAll ?? 0)) +
      Number(other.p95 < s.p95) + Number((other.tokensPerPass ?? Infinity) < s.tokensPerPass!), 0))
  }
  const ids = [...new Set([...Object.values(leaders), ...pool.sort((a,b) => b.passed - a.passed).map(s => s.strategy)])]
  return { leaders, ids: ids.slice(0, limit) }
}

export function screenIds(steps: {run: Run; candidate: Choice}[], replay: boolean, options: Objective = {}) {
  const scores = new Map<Strategy, Score>()
  for (const {run, candidate} of steps) {
    if (run.pruned || scores.has(candidate.id)) continue
    const [score] = validationMetrics(run, candidate.id, options.prices)
    if (score) scores.set(candidate.id, score)
  }
  return shortlist([...scores.values()], replay, 8, options).ids
}

export function finalists(screen: Run, replay: boolean, options: Objective = {}) {
  return shortlist(validationMetrics(screen, screen.config.strategies[0],options.prices), replay, 5, options)
}

export function removals(id: Strategy) {
  return editsFor(id, [], new Set()).filter(choice => choice.operation === 'remove')
}

export function attempt(before: Run, current: Strategy, run: Run, candidate: Choice) {
  const passed = successes(run, candidate.id)
  const previous = successes(before, current)
  const categories: Record<string, {affectedTasks: number; recovered: number}> = {}
  for (const row of before.records) {
    if (row.strategy !== current || row.status === 'error' || row.status === 'pass') continue
    const labels = row.checks.filter(check => !check.passed).map(check => check.name)
    if (!labels.length) labels.push(row.status)
    for (const key of Object.keys(failureGroups(Object.fromEntries(labels.map(label => [label,1]))))) {
      const group = categories[key] ??= { affectedTasks: 0, recovered: 0 }
      group.affectedTasks++
      if (passed.has(row.id)) group.recovered++
    }
  }
  const prior = measure(before,current).tokens
  const next = measure(run,candidate.id).tokens
  const actions = (id: Strategy) => documentFor(id).steps.map(step => step.when ? step.when + '.' + step.action : step.action)
  const old = actions(current), updated = actions(candidate.id)
  return { current, candidate: candidate.id, operation: candidate.operation, categories,
    added: updated.filter(action => !old.includes(action)), removed: old.filter(action => !updated.includes(action)),
    recovered: [...passed].filter(id => !previous.has(id)).length,
    regressions: [...previous].filter(id => !passed.has(id)).length,
    tokenDelta: prior === null || next === null ? null : next - prior }
}
