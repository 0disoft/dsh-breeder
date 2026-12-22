import {flashRoute} from './flash-model'
import bundled from './default-catalog.json'
import { modelKey } from './library'
import { digest, workTypes } from './project-state'
import { documentFor, strategyDefinition, strategyIds, releaseDocuments } from './strategy'
import { versions } from './versions'

type Summary = { passed: number; tokens: number; costUsd: number | null }
export type DefaultReview = {
  schema: 1
  release: string
  model: string
  task: string
  execution: 'system-prompt'
  strategy: typeof strategyIds[number] | keyof typeof releaseDocuments
  definition: string
  compatibility: typeof versions
  evidence: {
    approved: true
    independent: true
    online: true
    holdout?: { discovery: string; validation: string; regressions: 0; referenceFingerprint?: string; reference?: string; peakTokens?: number; elapsedMs?: { baseline: number; candidate: number } }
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
      !(Object.hasOwn(releaseDocuments,strategy) || strategyIds.some(id=>id===strategy)) || documentFor(strategy).steps.length !== 1 ||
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
    if (holdout.referenceFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(holdout.referenceFingerprint)) throw Error('Invalid reference fingerprint')
    if (holdout.reference !== undefined || holdout.peakTokens !== undefined) {
      if (typeof holdout.reference !== 'string' || !/^[a-f0-9]{64}$/.test(holdout.reference) ||
          typeof holdout.peakTokens !== 'number' || !Number.isSafeInteger(holdout.peakTokens) ||
          holdout.peakTokens < candidate.tokens / pairedTasks || holdout.peakTokens > candidate.tokens)
        throw Error('Invalid comparison evidence')
    }
    if (![holdout.discovery, holdout.validation].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) ||
        holdout.discovery === holdout.validation || holdout.regressions !== 0 ||
        (holdout.elapsedMs !== undefined && ![holdout.elapsedMs.baseline, holdout.elapsedMs.candidate]
          .every(ms => Number.isFinite(ms) && ms > 0))) throw Error('Invalid holdout evidence')
  }
  const policy = { schema, release, model, task, execution, strategy, definition, compatibility: versions,
    evidence: { approved, independent, online, report, pairedTasks, baseline: summary(baseline), candidate: summary(candidate),
      ...(holdout ? { holdout: { discovery: holdout.discovery, validation: holdout.validation, regressions: holdout.regressions,
        ...(holdout.referenceFingerprint ? {referenceFingerprint:holdout.referenceFingerprint} : {}),
        ...(holdout.reference ? { reference: holdout.reference, peakTokens: holdout.peakTokens } : {}),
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
  return result.filter(item => item.task === 'general' || !!item.evidence.holdout?.referenceFingerprint &&
    defaultFor(item.model, undefined, result)?.fingerprint === item.evidence.holdout.referenceFingerprint)
}

export const defaults = releaseCatalog(bundled)

export const goals = ['quality', 'balanced', 'economy'] as const
export type Preference = { task?: string; goal?: typeof goals[number]; fingerprint?: string }

export function comparable(items: readonly Package[]) {
  if (items.length < 2) return true
  const first = items[0]
  const base = first.evidence
  if (!base.holdout?.reference || new Set(items.map(p => p.strategy)).size !== items.length) return false
  return items.every(({ model, task, evidence: e }) => model === first.model && task === first.task &&
    e.holdout?.reference === base.holdout?.reference && e.holdout?.validation === base.holdout?.validation &&
    e.pairedTasks === base.pairedTasks && e.baseline.passed === base.baseline.passed &&
    e.baseline.tokens === base.baseline.tokens && e.holdout?.regressions === 0)
}

export function candidatesFor(model: string, task?: string, catalog: readonly Package[] = defaults, usage: "review" | "chat" = "review"): Package[] {
  if (task && !workTypes.includes(task)) return []
  // A bundled instruction only adds text. Live experiments verify the alias before each call.
  const parts = model.split('@')
  const native = parts.length === 1 || (parts.length === 2 && ['deepseek','deepseek-account'].includes(parts[0]))
  const shared = native && flashRoute(parts.at(-1)!) ? 'deepseek-v4.1-flash-1214' : undefined
  for (const scope of new Set([task, task?.split(':')[0], 'general'])) {
    const exact = catalog.filter(item => item.model === model && item.task === scope)
    const matches = exact.length || !shared ? exact : catalog.filter(item => item.model === shared && item.task === scope)
    if (matches.length) return comparable(matches) ? matches : []
  }
  // Only chat may reuse general guidance across providers. Evidence stays model-specific.
  if (usage === 'chat' && model) {
    const general = catalog.filter(item => item.model === 'deepseek-v4.1-flash-1214' && item.task === 'general')
    if (comparable(general)) return general
  }
  return []
}

export function defaultFor(model: string, task?: string, catalog: readonly Package[] = defaults, pref: Preference = {}, usage: "review" | "chat" = "review") {
  const items = candidatesFor(model, task, catalog, usage)
  const explicit = items.find(item => item.fingerprint === pref.fingerprint)
  if (explicit) return explicit
  return items.sort((a, b) => {
    const wins = b.evidence.candidate.passed - a.evidence.candidate.passed
    const tokens = a.evidence.candidate.tokens - b.evidence.candidate.tokens
    const peak = (a.evidence.holdout?.peakTokens ?? 0) - (b.evidence.holdout?.peakTokens ?? 0)
    const rank = pref.goal === 'economy' ? tokens || wins :
      pref.goal === 'quality' ? wins || peak || tokens : wins || tokens
    return rank || a.fingerprint.localeCompare(b.fingerprint)
  })[0]
}
