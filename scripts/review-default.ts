import { readFileSync } from 'node:fs'
import { digest } from '../src/project-state'
import { defaultFor, packageDefault, type DefaultReview } from '../src/default-policy'
import { version } from '../package.json'

type Run = { passed: boolean; tokens: number; elapsedMs?: number; model: string; strategy: string }
type Pair = { taskHash: string; baseline: Run; candidate: Run }
export type Validation = Omit<DefaultReview, 'evidence' | 'release'> & {
  referenceFingerprint?: string
  referenceStrategy?: DefaultReview['strategy']
  online: true
  independent: true
  discovery: string[]
  validation: Pair[]
}

function setHash(ids: string[]) {
  if (!ids.length || ids.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) ||
      new Set(ids).size !== ids.length) throw Error('Invalid or repeated task')
  return digest(JSON.stringify([...ids].sort()))
}

export function reviewDefault(data: Validation, approval: string) {
  const report = digest(JSON.stringify(data))
  if (report !== approval) throw Error('Review this report before approval: ' + report)
  const { schema, model, task, execution, strategy, definition, compatibility, online, independent, validation } = data
  if (!Array.isArray(data.discovery) || !Array.isArray(validation)) throw Error('Missing task sets')
  if (task !== 'general') {
    const base = defaultFor(model)
    if (!base || base.fingerprint !== data.referenceFingerprint || base.strategy !== data.referenceStrategy ||
        strategy === base.strategy) throw Error('Expected comparison with the bundled general instruction')
  } else if (data.referenceStrategy !== undefined || data.referenceFingerprint !== undefined) {
    throw Error('General instructions require the original baseline')
  }
  const discovery = setHash(data.discovery)
  const heldOut = setHash(validation.map(row => row.taskHash))
  const seen = new Set(data.discovery)
  const baseline = { passed: 0, tokens: 0, costUsd: null }
  const candidate = { ...baseline }
  const elapsedMs = { baseline: 0, candidate: 0 }
  let timed = true
  let peakTokens = 0
  for (const pair of validation) {
    if (seen.has(pair.taskHash)) throw Error('Discovery and validation overlap')
    for (const arm of ['baseline', 'candidate'] as const) {
      const run = pair[arm]
      if (!run || run.model !== model || run.strategy !== (arm === 'baseline' ? data.referenceStrategy ?? 'baseline' : strategy) ||
          typeof run.passed !== 'boolean' || !Number.isSafeInteger(run.tokens) || run.tokens <= 0)
        throw Error('Invalid paired observation')
      const summary = arm === 'baseline' ? baseline : candidate
      summary.passed += Number(run.passed)
      summary.tokens += run.tokens
      if (run.elapsedMs === undefined) timed = false
      else if (!Number.isFinite(run.elapsedMs) || run.elapsedMs <= 0) throw Error('Invalid duration')
      else elapsedMs[arm] += run.elapsedMs
    }
    peakTokens = Math.max(peakTokens, pair.candidate.tokens)
    if (pair.baseline.passed && !pair.candidate.passed) throw Error('Regression on ' + pair.taskHash)
  }
  const reference = digest(JSON.stringify(validation.map(({ taskHash, baseline }) =>
    [taskHash, baseline.passed, baseline.tokens]).sort()))
  return packageDefault({
    schema, release: version, model, task, execution, strategy, definition, compatibility,
    evidence: { approved: true, online, independent, report, pairedTasks: validation.length, baseline, candidate,
      holdout: { referenceFingerprint:data.referenceFingerprint, discovery, validation: heldOut, regressions: 0, reference, peakTokens, elapsedMs: timed ? elapsedMs : undefined } },
  })
}

if (import.meta.main) {
  const [file, flag, approval] = process.argv.slice(2)
  if (!file) throw Error('Usage: bun scripts/review-default.ts report.json [--approve <report hash>]')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const hash = digest(JSON.stringify(data))
  if (!flag) {
    const { evidence, model, task, strategy } = reviewDefault(data, hash)
    console.log(JSON.stringify({ model, task, strategy, ...evidence, approved: false }, null, 2))
  } else if (flag === '--approve') console.log(JSON.stringify(reviewDefault(data, approval), null, 2))
  else throw Error('Expected --approve <report hash>')
}
