import { benchmark, report, type Config, type Driver, type Progress, type Run, type Strategy } from './benchmark'
import { parentIds } from './index'
import { discovery, holdout } from './suite'

export const population: Strategy[] = ['baseline', ...parentIds, 'combined']
export type Experiment = {
  parents: readonly Strategy[]
  search: Run
  validation: Run | null
}

import { compare, consistentHashes, groupTrials, matchesSuite } from './evaluation'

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

export async function breed(options: Omit<Config, 'strategies'>, execute: Driver, progress?: Progress): Promise<Experiment> {
  const search = await benchmark(discovery, { ...options, strategies: [...population] }, execute, progress)
  const winner = select(search)?.winner
  const remaining = options.maxRuns - search.records.length
  let validation: Run | null = null
  if (winner && remaining > 0) {
    validation = await benchmark(holdout, {
      ...options, maxRuns: remaining, strategies: ['baseline', winner],
    }, execute, progress)
  }
  return { parents: parentIds, search, validation }
}

export function assessExperiment({ search, validation, parents }: Experiment) {
  const total = search.records.length + (validation?.records.length ?? 0)
  const validSearch = parents.join(',') === parentIds.join(',') &&
    matchesSuite(search, discovery.map(t => t.id), population)
  const selection = validSearch ? select(search) : null
  const pending = { selection, outcome: 'pending' } as const
  if (!selection) return pending
  const { winner } = selection
  if (!winner) return validation ? pending : { selection, outcome: 'unchanged' as const }
  if (!validation) return pending
  const { pairs, incomplete } = groupTrials(validation)
  const versions = new Set([...search.records, ...validation.records].map(row => row.host).filter(Boolean))
  if (incomplete || !consistentHashes([search, validation]) || versions.size !== 1 || total > search.config.maxRuns ||
      validation.config.repeats !== search.config.repeats || validation.config.timeoutMs !== search.config.timeoutMs ||
      !matchesSuite(validation, holdout.map(t => t.id), ['baseline', winner])) return pending
  const result = compare(pairs, winner, 'baseline')
  if (result.losses) return { selection, outcome: 'regression' as const }
  if (result.wins) return { selection, outcome: 'better' as const }
  return { selection, outcome: result.economical ? 'economical' as const : 'unchanged' as const }
}

export function experimentReport(experiment: Experiment) {
  const { search, validation, parents } = experiment
  const { selection, outcome } = assessExperiment(experiment)
  const total = search.records.length + (validation?.records.length ?? 0)
  const lines = [
    '# Breeder 교배 실험', '',
    '고정 응답 재생입니다. 실제 모델의 개선 여부와 도구 사용 지시 준수는 측정하지 않습니다.', '',
    '부모: ' + parents.join(' × ') + ' → combined · 전체 실행: ' + total + '/' + search.config.maxRuns, '',
  ]
  const decision = {
    pending: '판정 보류', regression: '기존 과제 실패 · 기본 전략 유지', unchanged: '개선 없음 · 기본 전략 유지',
    better: '예비 추천: ' + selection?.winner, economical: '절약형 후보: ' + selection?.winner,
  }[outcome]
  if (selection) {
    lines.push('| 자식 대비 부모 | 자식만 성공 | 부모만 성공 |', '|---|---:|---:|')
    for (const row of selection.parents) lines.push('| ' + row.id + ' | ' + row.wins + ' | ' + row.losses + ' |')
    lines.push('', selection.superior ? '탐색에서 자식이 두 부모보다 더 많이 통과했습니다.' : '두 부모 대비 교배 효과를 확인하지 못했습니다.')
    const winner = selection.winner
    if (winner) lines.push('', '독립 검증 대상: ' + winner)
    if (winner && !validation) lines.push('', '독립 검증을 실행할 예산 또는 기록이 없습니다.')
    if (validation && outcome === 'pending') lines.push('', '검증 기록 누락, 설정 불일치 또는 호스트 변경')
  }
  lines.splice(2, 0, '**' + decision + '**', '')
  lines.push('', report(search).markdown.replace('# Breeder 오프라인 비교', '## 탐색'))
  if (validation) lines.push('', report(validation).markdown.replace('# Breeder 오프라인 비교', '## 독립 검증'))
  return { markdown: lines.join(String.fromCharCode(10)), incomplete: outcome === 'pending', decision }
}
