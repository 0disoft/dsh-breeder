import { attempt, screenIds, finalists as screened, removals } from './portfolio'
import { type ProjectCheck, type ProjectSpec } from './project-validation'
import { groupTrials, successes, covers } from './evaluation'
import { TrialFailure, type Progress, runTrials, type Run, type Strategy, type TrialDriver } from './benchmark'
import { type Usage } from './index'
import { suiteFor, type Suite } from './suite'

import { editsFor, compose, actions, baseOf, conditions, ruleChoice, choicesFor, type Choice } from './strategy'
export type { Choice } from './strategy'
import { selectParents, measure, failureGroups } from './population'
const fixed = 'combined'
import { benefit, type Objective, type Goal } from './objective'
import { validationMetrics } from './evaluation'
export type { Goal } from './objective'
export type Feedback = { previousAttempts?: ReturnType<typeof attempt>[]; rules?: { conditions: typeof conditions; actions: typeof actions }; goal?: Goal; projectFailures?: Record<string,number>; projectTasks?: string[]; current: Strategy; failures: Record<string, number>; categories?: Record<string, number>; choices: Choice[] }
export type Propose = (input: Feedback) => Promise<{ id: unknown; steps?: unknown; when?: unknown; action?: unknown; usage: Usage | null }>
export type Settings = Objective & { portfolio?: boolean; adaptive?: boolean; concurrency?: number; goal?: Goal; rules?: boolean; replay?: boolean; projectSpec?: ProjectSpec; seed: number; budget: number; timeoutMs: number; current?: Strategy; suite?: Suite; retryReserve?: number; validationRepeats?: number }

type Generation = {
  effect?: ReturnType<typeof attempt>
  reused?: boolean
  candidate: Choice
  proposalUsage: Usage | null
  parents?: Strategy[]
  reason?: string
  tokens?: number | null
  elapsed?: number
  improved: boolean
  run: Run
}
type Arm = {
  failure?: string
  proposalRetries?: number
  best: Strategy
  spent: number
  stop: 'budget' | 'stalled' | 'exhausted' | 'invalid' | 'incomplete'
  generations: Generation[]
}

function failures(run: Run, id: Strategy) {
  const counts: Record<string, number> = {}
  for (const row of run.records) {
    if (row.strategy !== id || row.status === 'pass' || row.status === 'error') continue
    const labels = row.checks.filter(check => !check.passed).map(check => check.name)
    if (!labels.length) labels.push(row.status)
    for (const label of labels) counts[label] = (counts[label] ?? 0) + 1
  }
  return counts
}

export function requestPlan(options: Settings) {
  if (![1,2,3,4].includes(options.concurrency ?? 1)) throw Error('Concurrency must be 1..4')
  const { budget, retryReserve = 1, validationRepeats = 1 } = options
  if (!Number.isInteger(validationRepeats) || validationRepeats < 1 || validationRepeats > 10) {
    throw Error('Validation repeats must be 1..10')
  }
  const { discovery, holdout } = suiteFor(options.suite)
  if (!Number.isInteger(retryReserve) || retryReserve < 0 || retryReserve > 8) throw Error('Retry reserve must be 0..8')
  if (!Number.isInteger(budget) || budget < discovery.length + 1 || budget > 64) {
    throw new Error('Per-arm request budget must be ' + (discovery.length + 1) + '..64')
  }
  const initialLimit = 2 * discovery.length + retryReserve
  const validationLimit = (count: number) => count * holdout.length * validationRepeats + retryReserve
  // Up to eight screened strategies and one original with up to nine single-step omissions.
  const extra = options.portfolio ? 2 * discovery.length * 18 + 2 * retryReserve : 0
  const limit = initialLimit + 2 * budget + extra + validationLimit(4 + Number(!!options.current) + (options.portfolio ? 5 : 0))
  return { discovery, holdout, initialLimit, validationLimit, validationRepeats, limit }
}

export async function evolve(options: Settings, execute: TrialDriver, propose: Propose, progress?: Progress) {
  const { budget, seed, timeoutMs } = options
  const { discovery, holdout, initialLimit, validationLimit, validationRepeats } = requestPlan(options)
  const initial = await runTrials(discovery, {
    phase:'initial', concurrency: options.concurrency, seed, timeoutMs, repeats: 1, strategies: ['baseline', fixed], maxRuns: initialLimit,
  }, execute, progress)
  const initialGroups = groupTrials(initial)
  const host = [...initialGroups.versions][0]
  const baseline = successes(initial, 'baseline')
  const start = covers(successes(initial, fixed), baseline) ? fixed : 'baseline'

  // Only exact duplicates within this deterministic discovery run can be shared.
  const cache = new Map<Strategy, Run>()
  async function search(guided: boolean) {
    const arm: Arm = { best: start, spent: 0, stop: 'budget', generations: [] }
    const tried = new Set<Strategy>(['baseline', fixed])
    const scores = [measure(initial, 'baseline'), measure(initial, fixed)]
    let bestRun = initial
    let stalled = 0
    let state = seed
    while (budget - arm.spent >= discovery.length + Number(guided)) {
      const parents = selectParents(scores, arm.best)
      const choices = choicesFor(parents, tried)
      if (options.adaptive && guided) {
        const edits = editsFor(arm.best, parents, tried)
        const texts = new Set(edits.map(choice => choice.instruction))
        choices.splice(0, choices.length, ...edits, ...choices.filter(choice => !texts.has(choice.instruction)))
      }
      if (!choices.length) {
        arm.stop = 'exhausted'
        break
      }
      let candidate: Choice | undefined
      let proposalUsage: Usage | null = null
      if (guided) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          arm.spent++
          try {
            const counts = failures(bestRun, arm.best)
            const answer = await propose({ goal: options.goal, rules: options.rules ? { conditions, actions } : undefined,
              previousAttempts: arm.generations.flatMap(step => step.effect ? [step.effect] : []).slice(-6),
              projectTasks: options.projectSpec?.partitions ? undefined : options.projectSpec?.focus, current: arm.best, failures: counts, categories: failureGroups(counts), choices })
            candidate = choices.find(choice => choice.id === answer.id)
            if (candidate && answer.steps !== undefined) candidate = options.rules ? compose(candidate, answer.steps) : undefined
            else if (candidate && (answer.when !== undefined || answer.action !== undefined)) {
              candidate = options.rules ? ruleChoice(candidate, answer.when, answer.action) : undefined
            }
            if (candidate && tried.has(candidate.id)) candidate = undefined
            proposalUsage = answer.usage
            break
          } catch (error) {
            if (attempt === 1 && error instanceof TrialFailure && error.retryable && budget - arm.spent > discovery.length) {
              arm.proposalRetries = (arm.proposalRetries ?? 0) + 1
              await error.wait()
              continue
            }
            arm.failure = error instanceof TrialFailure ? error.kind : 'proposal'
            break
          }
        }
      } else {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0
        candidate = choices[Math.floor(state / 4294967296 * choices.length)]
      }
      if (!candidate) {
        arm.stop = 'invalid'
        break
      }
      const cached = options.replay ? cache.get(candidate.id) : undefined
      const previous = successes(bestRun, arm.best)
      const prune = !options.portfolio && options.adaptive && candidate.operation !== 'remove'
      const run = cached ?? await runTrials(discovery, {
        phase: guided ? 'guided' : 'random',
        concurrency: options.concurrency, seed, timeoutMs, repeats: 1, strategies: [candidate.id], maxRuns: budget - arm.spent,
      }, execute, progress, prune ? previous : undefined)
      arm.spent += run.records.length
      const step: Generation = { reused: !!cached, candidate, run, proposalUsage, improved: false }
      arm.generations.push(step)
      const groups = groupTrials(run)
      if (groups.incomplete || !groups.versions.has(host)) {
        arm.stop = 'incomplete'
        break
      }
      if (options.replay && !cached && !run.pruned && run.records.length === discovery.length) cache.set(candidate.id, run)
      const passed = successes(run, candidate.id)
      if (run.pruned) {
        tried.add(candidate.id)
        if (++stalled === 2) { arm.stop = 'stalled'; break }
        continue
      }
      step.effect = attempt(bestRun, arm.best, run, candidate)
      step.improved = passed.size > previous.size && covers(passed, previous)
      tried.add(candidate.id)
      tried.add(baseOf(candidate.id))
      const score = measure(run, candidate.id)
      const prior = measure(bestRun, arm.best)
      const nextMetric = validationMetrics(run,candidate.id,options.prices)[0]
      const priorMetric = validationMetrics(bestRun,arm.best,options.prices).find(m => m.strategy === arm.best)!
      if (options.goal !== 'stability' && passed.size === previous.size && covers(passed,previous) &&
          benefit(nextMetric,priorMetric,options)) step.improved = true
      scores.push(score)
      step.parents = selectParents(scores, step.improved ? candidate.id : arm.best)
      step.tokens = score.tokens === null || prior.tokens === null ? null : score.tokens - prior.tokens
      step.elapsed = score.elapsed - prior.elapsed
      step.reason = step.improved ? (passed.size > previous.size ? '성공 증가' : '동일 성공 · 목표 개선') : !covers(passed, previous) ? '기존 성공 손실' : '추가 성공 없음'
      if (step.improved) {
        arm.best = candidate.id
        bestRun = run
        stalled = 0
      } else if (!options.portfolio && ++stalled === 2) {
        arm.stop = 'stalled'
        break
      }
    }
    return arm
  }

  const result: { screen?: Run; ablation?: Run; projectCheck?: ProjectCheck; options: Settings; initial: Run; guided: Arm | null; random: Arm | null; validation: Run | null } = {
    options, initial, guided: null, random: null, validation: null,
  }
  if (initialGroups.incomplete) return result
  result.guided = await search(true)
  if (['invalid', 'incomplete'].includes(result.guided.stop)) return result
  result.random = await search(false)
  if (result.random.stop === 'incomplete') return result
  const finalists = new Set<Strategy>(['baseline', fixed, result.guided.best, result.random.best])
  if (options.current) finalists.add(options.current)
  if (options.portfolio) {
    const repeat = (phase: string, strategies: Strategy[]) => runTrials(discovery, {
      phase, strategies, concurrency: options.concurrency, seed, timeoutMs, repeats: 2,
      maxRuns: strategies.length * discovery.length * 2 + (options.retryReserve ?? 1),
    }, execute, progress)
    const shortlist = screenIds([...result.guided.generations, ...result.random.generations], !!options.replay, options)
    if (shortlist.length) {
      result.screen = await repeat('screen', shortlist)
      if (groupTrials(result.screen).incomplete) return result
      for (const id of screened(result.screen, !!options.replay, options).ids) finalists.add(id)
    }
    const subject = result.guided.best
    const variants = removals(subject)
    if (variants.length) {
      result.ablation = await repeat('ablation', [subject, ...variants.map(choice => choice.id)])
      if (groupTrials(result.ablation).incomplete) return result
    }
  }
  result.validation = await runTrials(holdout, {
    phase: 'validation',
    concurrency: options.concurrency, seed, timeoutMs, repeats: validationRepeats, strategies: [...finalists], maxRuns: validationLimit(finalists.size),
  }, execute, progress)
  return result
}

export type Evolution = Awaited<ReturnType<typeof evolve>>

export { assessEvolution } from './decision'
export { evolutionReport } from './evolution-report'
