import { compare, consistentHashes, groupTrials, matchesSuite } from './evaluation'
import { TrialFailure, type Progress, hash, runTrials, type Run, type Strategy, type TrialDriver } from './benchmark'
import { strategies, type Usage } from './index'
import { suiteFor, type Suite } from './suite'

const ids = Object.keys(strategies) as Strategy[]
const fields = ['reproduce', 'boundary', 'contract'] as const
const fixed = 'combined'
export type Choice = { id: Strategy; parents: Strategy[]; instruction: string }
export type Feedback = { current: Strategy; failures: Record<string, number>; choices: Choice[] }
export type Propose = (input: Feedback) => Promise<{ id: unknown; usage: Usage | null }>
export type Settings = { seed: number; budget: number; timeoutMs: number; current?: Strategy; suite?: Suite; retryReserve?: number }

type Generation = {
  candidate: Choice
  proposalUsage: Usage | null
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

// Only differences in the three known instructions may be inherited.
function choicesFor(history: Strategy[], hashes: Map<Strategy, string>) {
  const used = new Set(history.map(id => hashes.get(id)))
  const choices: Choice[] = []
  const differs = (a: Strategy, b: Strategy, field: typeof fields[number]) =>
    strategies[a].includes(strategies[field]) !== strategies[b].includes(strategies[field])
  for (const id of ids) {
    const digest = hashes.get(id)!
    if (used.has(digest)) continue
    let parents: Strategy[] = []
    for (const left of history) {
      const right = history.find(other => other !== left && fields.every(field =>
        !differs(id, left, field) || !differs(id, other, field)))
      if (right) {
        parents = [left, right]
        break
      }
    }
    if (!parents.length) {
      const source = history.find(parent => fields.filter(field => differs(id, parent, field)).length === 1)
      if (!source) continue
      parents = [source]
    }
    choices.push({ id, parents, instruction: strategies[id] })
    used.add(digest)
  }
  return choices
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

export async function evolve(options: Settings, execute: TrialDriver, propose: Propose, progress?: Progress) {
  const { budget, seed, timeoutMs, retryReserve = 1 } = options
  const { discovery, holdout } = suiteFor(options.suite)
  if (!Number.isInteger(retryReserve) || retryReserve < 0 || retryReserve > 8) throw Error('Retry reserve must be 0..8')
  if (!Number.isInteger(budget) || budget < discovery.length + 1 || budget > 64) {
    throw new Error('Per-arm request budget must be ' + (discovery.length + 1) + '..64')
  }
  const hashes = new Map<Strategy, string>()
  for (const id of ids) hashes.set(id, await hash(strategies[id]))
  const initial = await runTrials(discovery, {
    seed, timeoutMs, repeats: 1, strategies: ['baseline', fixed], maxRuns: 2 * discovery.length + retryReserve,
  }, execute, progress)
  const initialGroups = groupTrials(initial)
  const host = [...initialGroups.versions][0]
  const baseline = successes(initial, 'baseline')
  const start = covers(successes(initial, fixed), baseline) ? fixed : 'baseline'

  async function search(guided: boolean) {
    const arm: Arm = { best: start, spent: 0, stop: 'budget', generations: [] }
    const history: Strategy[] = [start, start === fixed ? 'baseline' : fixed]
    let bestRun = initial
    let stalled = 0
    let state = seed
    while (budget - arm.spent >= discovery.length + Number(guided)) {
      const choices = choicesFor(history, hashes)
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
            const answer = await propose({ current: arm.best, failures: failures(bestRun, arm.best), choices })
            candidate = choices.find(choice => choice.id === answer.id)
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
      const run = await runTrials(discovery, {
        seed, timeoutMs, repeats: 1, strategies: [candidate.id], maxRuns: budget - arm.spent,
      }, execute, progress)
      arm.spent += run.records.length
      const step = { candidate, run, proposalUsage, improved: false }
      arm.generations.push(step)
      const groups = groupTrials(run)
      if (groups.incomplete || !groups.versions.has(host)) {
        arm.stop = 'incomplete'
        break
      }
      const passed = successes(run, candidate.id)
      const previous = successes(bestRun, arm.best)
      step.improved = passed.size > previous.size && covers(passed, previous)
      history.push(candidate.id)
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

  const result: { options: Settings; initial: Run; guided: Arm | null; random: Arm | null; validation: Run | null } = {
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
    seed, timeoutMs, repeats: 1, strategies: [...finalists], maxRuns: finalists.size * holdout.length + retryReserve,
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
  const pending = { outcome: 'pending', recommended: null } as const
  if (!validation || !guided || !random) return pending
  const runs = [initial, ...guided.generations.map(g => g.run), ...random.generations.map(g => g.run), validation]
  const hosts = new Set(runs.flatMap(run => run.records.map(row => row.host)).filter(Boolean))
  const required = new Set<Strategy>(['baseline', fixed, guided.best, random.best])
  if (options.current) required.add(options.current)
  const ids = discovery.map(t => t.id)
  if (hosts.size !== 1 || !consistentHashes(runs) || runs.some(run => groupTrials(run).incomplete || run.config.repeats !== 1) ||
      !matchesSuite(initial, ids, ['baseline', fixed]) ||
      !matchesSuite(validation, holdout.map(t => t.id), [...required])) return pending
  for (const arm of [guided, random]) {
    if (arm.stop === 'invalid' || arm.stop === 'incomplete' || arm.spent > options.budget) return pending
    const counted = arm.generations.reduce((sum, g) => sum + g.run.records.length + Number(arm === guided), 0)
    if (arm.spent !== counted + (arm.proposalRetries ?? 0)) return pending
    for (const step of arm.generations) {
      if (!matchesSuite(step.run, ids, [step.candidate.id])) return pending
    }
  }
  const { pairs } = groupTrials(validation)
  const current = options.current ?? 'baseline'
  const better = [current, 'baseline' as const, fixed].every(id => {
    const delta = compare(pairs, guided.best, id as Strategy)
    return delta.losses === 0 && delta.wins > 0
  })
  const control = compare(pairs, guided.best, random.best)
  if (better && control.wins > control.losses) return { outcome: 'recommend' as const, recommended: guided.best }
  if (options.current) return { outcome: 'current' as const, recommended: null }
  const fallback = compare(pairs, fixed, 'baseline')
  return { outcome: fallback.losses ? 'baseline' as const : 'fixed' as const, recommended: null }
}

export function evolutionReport(result: Evolution, offline: boolean) {
  const { options, guided, random, validation, initial } = result
  const { discovery, holdout } = suiteFor(options.suite)
  const { outcome, recommended } = assessEvolution(result)
  const calls = initial.records.length + (guided?.spent ?? 0) + (random?.spent ?? 0) + (validation?.records.length ?? 0)
  const lines = ['# Breeder 세대별 탐색', '', offline ? '고정 응답과 규칙 기반 제안입니다. 모델 성능 측정이 아닙니다.' :
    'DeepSeek API 직접 비교입니다. 데스크톱 도구 실행 실험이 아닙니다.', '',
    '평가: ' + (options.suite ?? 'smoke') + ' · 시드: ' + options.seed + ' · 총 요청: ' + calls + ' · 탐색별 상한: ' + options.budget, '']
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
        successes(run, candidate.id).size + '/' + discovery.length, improved ? '예' : '아니요'].join(' | ') + ' |')
    })
    lines.push('')
  }
  const decision = {
    pending: '판정 보류', recommend: '예비 추천: ' + recommended, current: '우위 없음 · 현재 프로젝트 전략 유지',
    fixed: '우위 없음 · 고정 조합 유지', baseline: '기본 전략 유지',
  }[outcome]
  const runs = [initial, ...[guided, random].flatMap(arm => arm?.generations.map(g => g.run) ?? [])]
  if (validation) runs.push(validation)
  const failures = runs.flatMap(run => run.records.filter(row => row.failure).map(row => row.failure))
  if (guided?.failure) lines.push('제안 오류: ' + guided.failure)
  if (failures.length) lines.push('평가 오류: ' + failures.join(', '))
  if (outcome !== 'pending' && validation) {
    lines.push('## 독립 검증', '')
    for (const id of validation.config.strategies) {
      lines.push('- ' + id + ': ' + successes(validation, id).size + '/' + holdout.length)
    }
  }
  lines.splice(2, 0, '**' + decision + '**', '')
  return { decision, recommended, incomplete: outcome === 'pending', markdown: lines.join(String.fromCharCode(10)) }
}
