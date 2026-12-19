import bundled from './default-catalog.json'
import { modelKey } from './library'
import { digest, workTypes } from './project-state'
import { documentFor, strategyDefinition, strategyIds } from './strategy'
import { versions } from './versions'

type Summary = { passed: number; tokens: number; costUsd: number | null }
export type DefaultReview = {
  schema: 1
  release: string
  model: string
  task: string
  execution: 'system-prompt'
  strategy: typeof strategyIds[number]
  definition: string
  compatibility: typeof versions
  evidence: {
    approved: true
    independent: true
    online: true
    holdout?: { discovery: string; validation: string; regressions: 0; elapsedMs?: { baseline: number; candidate: number } }
    report: string
    pairedTasks: number
    baseline: Summary
    candidate: Summary
  }
}

function validSummary(row: Summary, count: number) {
  return Number.isSafeInteger(row.passed) && row.passed >= 0 && row.passed <= count &&
    Number.isSafeInteger(row.tokens) && row.tokens > 0 &&
    (row.costUsd === null || (Number.isFinite(row.costUsd) && row.costUsd >= 0))
}

// Only aggregate fields from a release review may enter the distributed package.
export function packageDefault(review: DefaultReview) {
  const { schema, release, model, task, execution, strategy, definition, compatibility, evidence } = review
  const parts = model.split('@')
  const key = parts.length === 1 ? modelKey(model) : modelKey(parts[1], parts[0])
  if (schema !== 1 || typeof release !== 'string' || !/^\d+\.\d+\.\d+$/.test(release) ||
      key !== model || parts.at(-1) === 'offline-replay' || (task !== 'general' && !workTypes.includes(task)) ||
      execution !== 'system-prompt' || JSON.stringify(compatibility) !== JSON.stringify(versions) ||
      !strategyIds.includes(strategy) || documentFor(strategy).steps.length !== 1 ||
      definition !== digest(strategyDefinition(strategy))) throw Error('Incompatible default instruction')

  const { approved, independent, online, report, pairedTasks, baseline, candidate } = evidence
  if (approved !== true || independent !== true || online !== true || typeof report !== 'string' ||
      !/^[a-f0-9]{64}$/.test(report) || !Number.isSafeInteger(pairedTasks) || pairedTasks < 5 ||
      !validSummary(baseline, pairedTasks) || !validSummary(candidate, pairedTasks) ||
      !candidate.passed || candidate.passed < baseline.passed ||
      (candidate.passed === baseline.passed && candidate.tokens >= baseline.tokens)) {
    throw Error('Insufficient default instruction evidence')
  }
  const summary = ({ passed, tokens, costUsd }: Summary) => ({ passed, tokens, costUsd })
  const holdout = evidence.holdout
  if (holdout) {
    if (![holdout.discovery, holdout.validation].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) ||
        holdout.discovery === holdout.validation || holdout.regressions !== 0 ||
        (holdout.elapsedMs !== undefined && ![holdout.elapsedMs.baseline, holdout.elapsedMs.candidate]
          .every(ms => Number.isFinite(ms) && ms > 0))) throw Error('Invalid holdout evidence')
  }
  const policy = { schema, release, model, task, execution, strategy, definition, compatibility: versions,
    evidence: { approved, independent, online, report, pairedTasks, baseline: summary(baseline), candidate: summary(candidate),
      ...(holdout ? { holdout: { discovery: holdout.discovery, validation: holdout.validation, regressions: holdout.regressions,
        ...(holdout.elapsedMs ? { elapsedMs: { baseline: holdout.elapsedMs.baseline, candidate: holdout.elapsedMs.candidate } } : {}) } } : {}) } }
  return { ...policy, fingerprint: digest(JSON.stringify(policy)) }
}

type Package = ReturnType<typeof packageDefault>
export function loadDefaults(entries: readonly Package[]) {
  const policies: Package[] = []
  for (const entry of entries) {
    try {
      const policy = packageDefault(entry)
      if (policy.fingerprint === entry.fingerprint) policies.push(policy)
    } catch {
      // Reject individual stale entries without disabling project approvals.
    }
  }
  return policies
}

// Legacy summaries remain readable, but cannot become automatic defaults.
export function releaseCatalog(entries: unknown[]) {
  const result: Package[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !('fingerprint' in entry)) continue
    const [policy] = loadDefaults([entry as Package])
    if (policy?.evidence.holdout && JSON.stringify(entry) === JSON.stringify(policy)) result.push(policy)
  }
  return result
}

export const defaults = releaseCatalog(bundled)

export function defaultFor(model: string, task?: string, catalog: readonly Package[] = defaults) {
  if (task && !workTypes.includes(task)) return
  for (const scope of new Set([task, task?.split(':')[0], 'general'])) {
    const matches = catalog.filter(item => item.model === model && item.task === scope)
    if (matches.length) return matches.length === 1 ? matches[0] : undefined
  }
}
