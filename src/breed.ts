import { benchmark, groupTrials, median, report, type Config, type Driver, type Run, type Strategy } from './benchmark'
import { parentIds } from './index'
import { discovery, holdout } from './suite'

export const population: Strategy[] = ['baseline', ...parentIds, 'combined']
export type Experiment = {
  parents: readonly Strategy[]
  search: Run
  validation: Run | null
}

type Groups = ReturnType<typeof groupTrials>['pairs']

function compare(groups: Groups, candidate: Strategy, reference: Strategy) {
  let wins = 0
  let losses = 0
  const tokenRatios: number[] = []
  const timeRatios: number[] = []
  let shared = 0
  for (const group of groups.values()) {
    const base = group.get(reference)!
    const trial = group.get(candidate)!
    if (base.status === 'pass' && trial.status !== 'pass') losses++
    if (base.status !== 'pass' && trial.status === 'pass') wins++
    if (base.status !== 'pass' || trial.status !== 'pass') continue
    shared++
    if (!trial.usage || !base.usage || base.elapsedMs <= 0) continue
    const tokens = base.usage.inputTokens + base.usage.outputTokens
    if (tokens <= 0) continue
    tokenRatios.push((trial.usage.inputTokens + trial.usage.outputTokens) / tokens)
    timeRatios.push(trial.elapsedMs / base.elapsedMs)
  }
  const tokens = median(tokenRatios)
  const time = median(timeRatios)
  const economical = wins === 0 && losses === 0 && shared === groups.size && tokenRatios.length === shared &&
    typeof tokens === 'number' && tokens <= 0.9 && typeof time === 'number' && time <= 1.1
  return { candidate, wins, losses, economical }
}

function select(search: Run) {
  const { pairs, incomplete } = groupTrials(search)
  if (incomplete) return null
  const parents = parentIds.map(id => ({ id, ...compare(pairs, 'combined', id) }))
  const superior = parents.every(row => row.wins > row.losses)
  // In a tie prefer a single instruction over a more complex child.
  const ranked = population.slice(1)
    .map(id => compare(pairs, id, 'baseline'))
    .filter(row => row.losses === 0 && (row.wins > 0 || row.economical))
    .filter(row => row.candidate !== 'combined' || superior)
    .sort((a, b) => b.wins - a.wins)
  return { parents, superior, winner: ranked[0]?.candidate ?? null }
}

export async function breed(options: Omit<Config, 'strategies'>, execute: Driver): Promise<Experiment> {
  const search = await benchmark(discovery, { ...options, strategies: [...population] }, execute)
  const winner = select(search)?.winner
  const remaining = options.maxRuns - search.records.length
  let validation: Run | null = null
  if (winner && remaining > 0) {
    validation = await benchmark(holdout, {
      ...options, maxRuns: remaining, strategies: ['baseline', winner],
    }, execute)
  }
  return { parents: parentIds, search, validation }
}

function consistentHashes(runs: Run[]) {
  const tasks = new Map<string, string>()
  const strategies = new Map<Strategy, string>()
  for (const run of runs) {
    for (const row of run.records) {
      if (!row.taskHash || !row.strategyHash) return false
      if (tasks.has(row.id) && tasks.get(row.id) !== row.taskHash) return false
      if (strategies.has(row.strategy) && strategies.get(row.strategy) !== row.strategyHash) return false
      tasks.set(row.id, row.taskHash)
      strategies.set(row.strategy, row.strategyHash)
    }
  }
  return true
}

function matchesSuite(run: Run, ids: string[], expected: Strategy[]) {
  const { repeats, strategies } = run.config
  return strategies.join(',') === expected.join(',') && run.planned === ids.length * repeats * expected.length &&
    run.records.length <= run.config.maxRuns && run.records.every(row =>
      ids.includes(row.id) && Number.isInteger(row.repeat) && row.repeat >= 1 && row.repeat <= repeats)
}

export function experimentReport(experiment: Experiment) {
  const { search, validation, parents } = experiment
  const total = search.records.length + (validation?.records.length ?? 0)
  const lines = [
    '# Breeder 교배 실험', '',
    '고정 응답 재생입니다. 실제 모델의 개선 여부와 도구 사용 지시 준수는 측정하지 않습니다.', '',
    '부모: ' + parents.join(' × ') + ' → combined · 전체 실행: ' + total + '/' + search.config.maxRuns, '',
  ]
  const searchValid = consistentHashes([search]) && parents.join(',') === parentIds.join(',') &&
    matchesSuite(search, discovery.map(t => t.id), population)
  const selection = searchValid ? select(search) : null
  let decision = '판정 보류'
  if (selection) {
    lines.push('| 자식 대비 부모 | 자식만 성공 | 부모만 성공 |', '|---|---:|---:|')
    for (const row of selection.parents) lines.push('| ' + row.id + ' | ' + row.wins + ' | ' + row.losses + ' |')
    lines.push('', selection.superior ? '탐색에서 자식이 두 부모보다 더 많이 통과했습니다.' : '두 부모 대비 교배 효과를 확인하지 못했습니다.')
    const winner = selection.winner
    if (!winner && !validation) decision = '개선 없음 · 기본 전략 유지'
    if (winner) lines.push('', '독립 검증 대상: ' + winner)
    if (winner && !validation) lines.push('', '독립 검증을 실행할 예산 또는 기록이 없습니다.')
    if (winner && validation) {
      const { pairs, incomplete } = groupTrials(validation)
      const versions = new Set([...search.records, ...validation.records].map(row => row.host).filter(Boolean))
      const valid = !incomplete && consistentHashes([search, validation]) && versions.size === 1 && total <= search.config.maxRuns &&
        validation.config.repeats === search.config.repeats && validation.config.timeoutMs === search.config.timeoutMs &&
        matchesSuite(validation, holdout.map(t => t.id), ['baseline', winner])
      if (valid) {
        const result = compare(pairs, winner, 'baseline')
        if (result.losses) decision = '기존 과제 실패 · 기본 전략 유지'
        else if (result.wins) decision = '예비 추천: ' + winner
        else if (result.economical) decision = '절약형 후보: ' + winner
        else decision = '개선 없음 · 기본 전략 유지'
      } else lines.push('', '검증 기록 누락, 설정 불일치 또는 호스트 변경')
    }
  }
  lines.splice(2, 0, '**' + decision + '**', '')
  lines.push('', report(search).markdown.replace('# Breeder 오프라인 비교', '## 탐색'))
  if (validation) lines.push('', report(validation).markdown.replace('# Breeder 오프라인 비교', '## 독립 검증'))
  return { markdown: lines.join(String.fromCharCode(10)), incomplete: decision === '판정 보류', decision }
}
