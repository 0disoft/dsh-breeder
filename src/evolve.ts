import { verified, type ProjectCheck, type ProjectSpec } from './project-validation'
import { frontier, validationMetrics, pairedRates, compare, consistentHashes, groupTrials, matchesSuite } from './evaluation'
import { TrialFailure, type Progress, runTrials, type Run, type Strategy, type TrialDriver } from './benchmark'
import { type Usage } from './index'
import { suiteFor, type Suite } from './suite'

import { editsFor, compose, actions, baseOf, conditions, ruleChoice, strategies, choicesFor, type Choice } from './strategy'
export type { Choice } from './strategy'
import { selectParents, measure, failureGroups } from './population'
const fixed = 'combined'
export type Goal = 'accuracy' | 'balanced' | 'economy'
export type Feedback = { rules?: { conditions: typeof conditions; actions: typeof actions }; goal?: Goal; projectTasks?: string[]; current: Strategy; failures: Record<string, number>; categories?: Record<string, number>; choices: Choice[] }
export type Propose = (input: Feedback) => Promise<{ id: unknown; steps?: unknown; when?: unknown; action?: unknown; usage: Usage | null }>
export type Settings = { adaptive?: boolean; concurrency?: number; goal?: Goal; rules?: boolean; replay?: boolean; projectSpec?: ProjectSpec; seed: number; budget: number; timeoutMs: number; current?: Strategy; suite?: Suite; retryReserve?: number; validationRepeats?: number }

type Generation = {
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

function successes(run: Run, id: Strategy) {
  return new Set(run.records.filter(r => r.strategy === id && r.status === 'pass').map(r => r.id))
}

function covers(candidate: Set<string>, previous: Set<string>) {
  return [...previous].every(id => candidate.has(id))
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
  const limit = initialLimit + 2 * budget + validationLimit(options.current ? 5 : 4)
  return { discovery, holdout, initialLimit, validationLimit, validationRepeats, limit }
}

export async function evolve(options: Settings, execute: TrialDriver, propose: Propose, progress?: Progress) {
  const { budget, seed, timeoutMs } = options
  const { discovery, holdout, initialLimit, validationLimit, validationRepeats } = requestPlan(options)
  const initial = await runTrials(discovery, {
    concurrency: options.concurrency, seed, timeoutMs, repeats: 1, strategies: ['baseline', fixed], maxRuns: initialLimit,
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
              projectTasks: options.projectSpec?.focus, current: arm.best, failures: counts, categories: failureGroups(counts), choices })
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
      const prune = options.adaptive && !candidate.changes[0]?.startsWith('제거:')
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
      step.improved = passed.size > previous.size && covers(passed, previous)
      tried.add(candidate.id)
      tried.add(baseOf(candidate.id))
      const score = measure(run, candidate.id)
      const prior = measure(bestRun, arm.best)
      const cheaper = score.tokens !== null && prior.tokens !== null && prior.tokens > 0 && score.tokens <= prior.tokens * 0.9
      if (options.goal && options.goal !== 'accuracy' && cheaper && passed.size > 0 && passed.size === previous.size && covers(passed, previous) &&
          (options.goal === 'economy' || score.elapsed <= prior.elapsed * 1.1)) step.improved = true
      scores.push(score)
      step.parents = selectParents(scores, step.improved ? candidate.id : arm.best)
      step.tokens = score.tokens === null || prior.tokens === null ? null : score.tokens - prior.tokens
      step.elapsed = score.elapsed - prior.elapsed
      step.reason = step.improved ? (passed.size > previous.size ? '성공 증가' : '동일 성공 · 토큰 절감') : !covers(passed, previous) ? '기존 성공 손실' : '추가 성공 없음'
      if (step.improved) {
        arm.best = candidate.id
        bestRun = run
        stalled = 0
      } else if (++stalled === 2) {
        arm.stop = 'stalled'
        break
      }
    }
    return arm
  }

  const result: { projectCheck?: ProjectCheck; options: Settings; initial: Run; guided: Arm | null; random: Arm | null; validation: Run | null } = {
    options, initial, guided: null, random: null, validation: null,
  }
  if (initialGroups.incomplete) return result
  result.guided = await search(true)
  if (['invalid', 'incomplete'].includes(result.guided.stop)) return result
  result.random = await search(false)
  if (result.random.stop === 'incomplete') return result
  const finalists = new Set<Strategy>(['baseline', fixed, result.guided.best, result.random.best])
  if (options.current) finalists.add(options.current)
  result.validation = await runTrials(holdout, {
    phase: 'validation',
    concurrency: options.concurrency, seed, timeoutMs, repeats: validationRepeats, strategies: [...finalists], maxRuns: validationLimit(finalists.size),
  }, execute, progress)
  return result
}

export type Evolution = Awaited<ReturnType<typeof evolve>>

const stopLabels = {
  budget: '남은 예산 부족', stalled: '2세대 연속 개선 없음', exhausted: '후보 소진',
  invalid: '제안 오류', incomplete: '평가 미완료',
}

export function assessEvolution(result: Evolution) {
  const { options, guided, random, validation, initial } = result
  const { discovery, holdout } = suiteFor(options.suite)
  const pending = { outcome: 'pending', recommended: null, search: 'inconclusive' } as const
  if (!validation || validation.pruned || initial.pruned || !guided || !random || !['accuracy','balanced','economy'].includes(options.goal ?? 'accuracy')) return pending
  const runs = [initial, ...guided.generations.map(g => g.run), ...random.generations.map(g => g.run), validation]
  const hosts = new Set(runs.flatMap(run => run.records.map(row => row.host)).filter(Boolean))
  const required = new Set<Strategy>(['baseline', fixed, guided.best, random.best])
  if (options.current) required.add(options.current)
  const ids = discovery.map(t => t.id)
  const repeats = options.validationRepeats ?? 1
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) return pending
  if (hosts.size !== 1 || !consistentHashes(runs) || runs.some(run => groupTrials(run).incomplete || run.config.seed !== options.seed || run.config.timeoutMs !== options.timeoutMs ||
        run.config.repeats !== (run === validation ? (options.validationRepeats ?? 1) : 1)) ||
      !matchesSuite(initial, ids, ['baseline', fixed]) ||
      !matchesSuite(validation, holdout.map(t => t.id), [...required])) return pending
  for (const arm of [guided, random]) {
    if (arm.stop === 'invalid' || arm.stop === 'incomplete' || arm.spent > options.budget) return pending
    const counted = arm.generations.reduce((sum, g) => sum + g.run.records.length + Number(arm === guided), 0)
    if (arm.spent !== counted + (arm.proposalRetries ?? 0)) return pending
    const base = successes(initial, 'baseline')
    const combined = successes(initial, fixed)
    let protectedIds = covers(combined, base) ? combined : base
    for (const step of arm.generations) {
      if (step.run.pruned) {
        if (!options.adaptive || step.improved || step.candidate.id === arm.best || step.run.planned >= ids.length ||
            !step.run.records.some(row => protectedIds.has(row.id) && row.status !== 'pass' && row.status !== 'error') ||
            !matchesSuite(step.run, ids.slice(0,step.run.planned), [step.candidate.id])) return pending
      } else if (!matchesSuite(step.run, ids, [step.candidate.id])) return pending
      if (step.improved) protectedIds = successes(step.run, step.candidate.id)
      if ((step.candidate.id.startsWith('doc:') || step.candidate.id.startsWith('rule:')) && ((!options.rules && !(options.adaptive && step.candidate.id.includes(':~') && !step.candidate.id.includes('.'))) || arm !== guided ||
          !Object.hasOwn(strategies, step.candidate.id) || strategies[step.candidate.id] !== step.candidate.instruction)) return pending
    }
  }
  const { pairs } = groupTrials(validation)
  const current = options.current ?? 'baseline'
  const control = compare(pairs, guided.best, random.best)
  const search = guided.best === random.best ? 'tie' : control.wins > control.losses ? 'guided' :
    control.wins < control.losses ? 'random' : guided.spent === random.spent ? 'tie' :
    guided.spent < random.spent ? 'guided' : 'random'
  // Neither arm owns the recommendation. Require no lost pass against any reference.
  const references = new Set<Strategy>([current, 'baseline', fixed])
  const goal = options.goal ?? 'accuracy'
  const costEffective = (candidate: Strategy, reference: Strategy) => {
    const a = measure(validation, candidate)
    const b = measure(validation, reference)
    return a.passed > 0 && a.tokens !== null && b.tokens !== null && b.tokens > 0 && a.tokens <= b.tokens * 0.9 &&
      (goal === 'economy' || a.elapsed <= b.elapsed * 1.1)
  }
  const candidates = [...new Set([guided.best, random.best])].filter(candidate => {
    if (candidate === current) return false
    const comparisons = [...references].map(id => compare(pairs, candidate, id))
    if (comparisons.some(delta => delta.losses > 0)) return false
    if (comparisons.every(delta => delta.wins > 0)) return true
    return goal !== 'accuracy' && !options.replay && compare(pairs, candidate, current).wins === 0 && costEffective(candidate, current)
  })
  let recommended: Strategy | null = candidates.length === 1 ? candidates[0] : null
  if (candidates.length === 2) {
    const [a, b] = candidates
    if (control.wins !== control.losses) recommended = control.wins > control.losses ? a : b
    else if (goal !== 'accuracy' && !options.replay && !control.losses) {
      if (costEffective(a,b)) recommended = a
      else if (costEffective(b,a)) recommended = b
    }
  }
  if (recommended && options.projectSpec && !verified(options.projectSpec, result.projectCheck, current, recommended)) return pending
  if (recommended) return { outcome: 'recommend' as const, recommended, search }
  if (options.current) return { outcome: 'current' as const, recommended: null, search }
  const fallback = compare(pairs, fixed, 'baseline')
  return { outcome: fallback.losses ? 'baseline' as const : 'fixed' as const, recommended: null, search }
}

type ReportData = Evolution & {
  roles?: { worker: { model: string }; optimizer: { model: string }; judge?: { model: string } }
  review?: string
  spending?: { limits: { inputPrice?: number; outputPrice?: number } }
}
export function evolutionReport(result: ReportData, offline: boolean) {
  const { options, guided, random, validation, initial } = result
  const { discovery, holdout } = suiteFor(options.suite)
  const { outcome, recommended, search } = assessEvolution(result)
  const skipped = random?.generations.filter(step => step.reused).reduce((sum, step) => sum + step.run.records.length, 0) ?? 0
  const calls = initial.records.length + (guided?.spent ?? 0) + (random?.spent ?? 0) + (validation?.records.length ?? 0) - skipped
  const lines = ['# Breeder 세대별 탐색', '', offline ? '고정 응답과 규칙 기반 제안입니다. 모델 성능 측정이 아닙니다.' :
    'API 직접 비교입니다.', '',
    '평가: ' + (options.suite ?? 'smoke') + ' · 시드: ' + options.seed + ' · 탐색·독립 검증 요청: ' + calls + ' · 탐색별 상한: ' + options.budget, '']
  lines.push('목표: ' + (options.goal ?? 'accuracy') + ' · 오프라인 중복 평가 생략: ' + skipped + '건')
  if (options.projectSpec) {
    lines.push('프로젝트 검증: ' + options.projectSpec.focus.join(', '))
    for (const row of result.projectCheck?.rows ?? []) {
      lines.push('- ' + row.task + ' · ' + row.strategy + ' · 검사 ' + row.checks.filter(Boolean).length + '/' + row.checks.length +
        ' · 재현 ' + (row.reproduced ? 'O' : 'X') + ' · 수정 후 검증 ' + (row.verified ? 'O' : 'X'))
    }
    if (result.projectCheck && !recommended) lines.push('프로젝트 검증 미통과 · 적용 불가')
  }
  if (result.roles) {
    const { worker, optimizer, judge } = result.roles
    lines.push('작업: ' + worker.model + ' · 전략 제안: ' + optimizer.model)
    if (judge) lines.push('참고 평가: ' + judge.model + ' · ' + (result.review ?? '미실행') + ' (채택 판정과 무관)')
    lines.push('')
  }
  for (const [name, arm] of [['제안 기반', guided], ['무작위', random]] as const) {
    if (!arm) continue
    const evaluations = arm.generations.flatMap(g => g.run.records)
    const proposals = arm.spent - evaluations.length
    const measured = evaluations.map(row => row.usage)
    if (arm === guided) measured.push(...arm.generations.map(g => g.proposalUsage))
    const tokens = measured.length === arm.spent && measured.every(Boolean)
      ? measured.reduce((sum, usage) => sum + usage!.inputTokens + usage!.outputTokens, 0)
      : '미측정'
    lines.push('## ' + name + ' · ' + stopLabels[arm.stop], '',
      '제안 ' + proposals + '회 · 평가 ' + evaluations.length + '회 · 최종 전략: ' + arm.best, '')
    if (!offline) lines.push('제안과 평가의 합산 토큰: ' + tokens, '')
    lines.push(
      '| 세대 | 부모 | 후보 | 통과 | 개선 |', '|---|---|---|---|---|')
    arm.generations.forEach(({ candidate, run, improved }, i) => {
      lines.push('| ' + [i + 1, candidate.parents.join(' × '), candidate.id,
        successes(run, candidate.id).size + '/' + run.planned, run.pruned ? '회귀로 조기 중단' : improved ? '예' : '아니요'].join(' | ') + ' |')
    })
    for (const step of arm.generations) {
      if (!step.reason) continue
      lines.push('', '- ' + step.candidate.id + ' · ' + step.candidate.changes.join(', ') + ' · ' + step.reason +
        ' · 토큰 차이 ' + (step.tokens ?? '미측정') + ' · 시간 차이 ' + step.elapsed + 'ms',
        '  - 다음 부모: ' + step.parents!.join(', '))
    }
    lines.push('')
  }
  const decision = {
    pending: '판정 보류', recommend: '예비 추천: ' + recommended, current: '우위 없음 · 현재 프로젝트 전략 유지',
    fixed: '우위 없음 · 고정 조합 유지', baseline: '기본 전략 유지',
  }[outcome]
  const runs = [initial, ...[guided, random].flatMap(arm => arm?.generations.map(g => g.run) ?? [])]
  if (validation) runs.push(validation)
  const failures = runs.flatMap(run => run.records.filter(row => row.failure).map(row => row.failure))
  const retries = runs.reduce((sum, run) => sum + run.records.filter(row => row.attempt > 1).length, 0)
  lines.push('실패한 평가 요청: ' + failures.length + '회 · 평가 재시도: ' + retries + '회 · 제안 재시도: ' + (guided?.proposalRetries ?? 0) + '회', '')
  if (guided?.failure) lines.push('제안 오류: ' + guided.failure)
  if (failures.length) lines.push('평가 오류: ' + failures.join(', '))
  if (outcome !== 'pending' && validation) {
    const repeats = validation.config.repeats
    const names: Record<string, string> = { guided: '제안 기반', random: '무작위', tie: '동률' }
    lines.push('탐색 비교: ' + names[search], '', '## 독립 검증 · ' + holdout.length + '문제 × ' + repeats + '회', '')
    const total = holdout.length * repeats
    for (const id of validation.config.strategies) {
      const count = validation.records.filter(row => row.strategy === id && row.status === 'pass').length
      lines.push('- ' + id + ': ' + count + '/' + total + ' (' + (count / total * 100).toFixed(1) + '%)')
    }
    const candidate = recommended ?? guided!.best
    const reference = options.current ?? 'baseline'
    const alternatives = frontier(validation, reference, offline)
    lines.push('', '회귀 없는 파레토 후보 (비교용): ' + (alternatives.map(m => m.strategy).join(', ') || '없음'))
    const pct = (rate: number | null) => rate === null ? '—' : (rate * 100).toFixed(1) + '%'
    lines.push('', '| 전략 | 첫 시도 성공률 | Pass^' + repeats + ' | 회귀율 | P95 실행 시간 | 성공당 토큰 | 성공당 USD(추정) |', '|---|---:|---:|---:|---:|---:|---:|')
    for (const m of validationMetrics(validation, reference, result.spending?.limits)) {
      lines.push('| ' + [m.strategy, pct(m.firstPass), pct(m.passAll), pct(m.regression), m.p95 + 'ms',
        offline ? '—' : m.tokensPerPass?.toFixed(1) ?? '—', offline ? '—' : m.usdPerPass?.toFixed(6) ?? '—'].join(' | ') + ' |')
    }
    if (recommended) {
      const before = measure(validation, reference)
      const after = measure(validation, recommended)
      const gap = (id: Strategy) => {
        const discoveryRun = [...guided!.generations, ...random!.generations].find(step => step.candidate.id === id)?.run
        if (!discoveryRun) return '—'
        return ((measure(discoveryRun, id).passed / discovery.length - measure(validation, id).passed / total) * 100).toFixed(1) + '%p'
      }
      lines.push('추천 후보의 탐색 − 독립 검증 성공률: ' + gap(recommended))
      lines.push('', '추천 근거: 통과 ' + before.passed + ' → ' + after.passed + ' · 토큰 ' + (before.tokens ?? '미측정') + ' → ' + (after.tokens ?? '미측정') +
        ' · 실행 시간 ' + before.elapsed + ' → ' + after.elapsed + 'ms', '추천 지시문: ' + strategies[recommended])
    }
    const stats = pairedRates(groupTrials(validation).pairs, candidate, reference)
    const pp = (rate: number) => (100 * rate).toFixed(1) + '%p'
    lines.push('', candidate + ' − ' + reference + ': ' + pp(stats.delta) + ' · 개선 ' + stats.wins + '개 · 퇴보 ' + stats.losses + '개',
      '과제 단위 95% 부트스트랩 구간: ' + pp(stats.lower) + ' ~ ' + pp(stats.upper))
    if (offline) lines.push('고정 응답으로 실제 모델의 신뢰도를 추정할 수 없습니다.')
    if (repeats < 2 || stats.tasks.size < 8 || stats.lower <= 0) lines.push('추가 검증 필요: 표본 부족 또는 개선 불확실')
    lines.push('', '| 과제 | ' + reference + ' | ' + candidate + ' |', '|---|---:|---:|')
    for (const [id, t] of stats.tasks) lines.push('| ' + id + ' | ' + t.reference + '/' + repeats + ' | ' + t.candidate + '/' + repeats + ' |')
  }
  lines.splice(2, 0, '**' + decision + '**', '')
  return { alternatives: validation && outcome !== 'pending' ? frontier(validation, options.current ?? 'baseline', offline) : [], decision, recommended, incomplete: outcome === 'pending', markdown: lines.join(String.fromCharCode(10)) }
}
