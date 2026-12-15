import type { Evolution } from './evolve'
import type { Strategy } from './benchmark'
import { frontier, validationMetrics, pairedRates, groupTrials, successes } from './evaluation'
import { suiteFor } from './suite'
import { measure } from './population'
import { finalists, removals } from './portfolio'
import { strategies } from './strategy'
import { assessEvolution } from './decision'

const stopLabels = {
  budget: '남은 예산 부족', stalled: '2세대 연속 개선 없음', exhausted: '후보 소진',
  invalid: '제안 오류', incomplete: '평가 미완료',
}

type ReportData = Evolution & {
  roles?: { worker: { model: string }; optimizer: { model: string }; judge?: { model: string } }
  review?: string
  spending?: { ledger?: import('./spending').Ledger; limits: { inputPrice?: number; outputPrice?: number } }
}
export function evolutionReport(result: ReportData, offline: boolean) {
  const { options, guided, random, validation, initial } = result
  const { discovery, holdout } = suiteFor(options.suite)
  const assessment = assessEvolution({...result, options:{...options,replay:offline}})
  const { outcome, recommended, search, confidence } = assessment
  const skipped = random?.generations.filter(step => step.reused).reduce((sum, step) => sum + step.run.records.length, 0) ?? 0
  const cached = [initial, ...[guided,random].flatMap(arm => arm?.generations.filter(g => !g.reused).map(g => g.run) ?? [])]
    .reduce((n,run) => n + run.records.filter(row => row.cached).length, 0)
  const calls = initial.records.length - cached + (guided?.spent ?? 0) + (random?.spent ?? 0) + (validation?.records.length ?? 0) - skipped +
    (result.screen?.records.length ?? 0) + (result.ablation?.records.length ?? 0)
  const lines = ['# Breeder 세대별 탐색', '', offline ? '고정 응답과 규칙 기반 제안입니다. 모델 성능 측정이 아닙니다.' :
    'API 직접 비교입니다.', '',
    '평가: ' + (options.suite ?? 'smoke') + ' · 시드: ' + options.seed + ' · 탐색·독립 검증 요청: ' + calls + ' · 탐색별 상한: ' + options.budget, '']
  lines.push('목표: ' + (options.goal ?? 'accuracy') + ' · 오프라인 중복 평가 생략: ' + skipped + '건')
  if (offline) lines.push('오프라인 응답 재사용: ' + cached + '건 · 독립 검증 제외')
  if (!offline && result.spending?.ledger) {
    lines.push('', '| 역할 | 요청 | 확인된 입력 | 확인된 출력 | 미확인 요청 | 예상 USD |','|---|---:|---:|---:|---:|---:|')
    for (const [role,label] of [['worker','작업'],['optimizer','제안'],['judge','평가'],['harness','하네스']] as const) {
      const row = result.spending.ledger[role]
      if (!row) continue
      const cost = row.unknown || row.usd === null ? '미확정' : row.usd.toFixed(6)
      lines.push('| ' + [label,row.requests,row.input,row.output,row.unknown,cost].join(' | ') + ' |')
    }
  }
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
      if (step.effect) lines.push('- ' + step.candidate.id + ' · 복구 ' + step.effect.recovered + '건 · 회귀 ' + step.effect.regressions + '건')
      lines.push('', '- ' + step.candidate.id + ' · ' + step.candidate.changes.join(', ') + ' · ' + step.reason +
        ' · 토큰 차이 ' + (step.tokens ?? '미측정') + ' · 시간 차이 ' + step.elapsed + 'ms',
        '  - 다음 부모: ' + step.parents!.join(', '))
    }
    lines.push('')
  }
  lines.push('검증 상태: ' + confidence)
  const decision = 'provisional' in assessment ? '추가 검증 필요: ' + assessment.provisional + ' · 표준 세트 2회 이상 권장' : {
    pending: '판정 보류', recommend: '예비 추천: ' + recommended, current: '우위 없음 · 현재 프로젝트 전략 유지',
    fixed: '우위 없음 · 고정 조합 유지', baseline: '기본 전략 유지',
  }[outcome]
  const runs = [initial, ...[guided, random].flatMap(arm => arm?.generations.map(g => g.run) ?? [])]
  if (result.screen) runs.push(result.screen)
  if (result.ablation) runs.push(result.ablation)
  if (validation) runs.push(validation)
  const failures = runs.flatMap(run => run.records.filter(row => row.failure).map(row => row.failure))
  const retries = runs.reduce((sum, run) => sum + run.records.filter(row => row.attempt > 1).length, 0)
  lines.push('실패한 평가 요청: ' + failures.length + '회 · 평가 재시도: ' + retries + '회 · 제안 재시도: ' + (guided?.proposalRetries ?? 0) + '회', '')
  if (guided?.failure) lines.push('제안 오류: ' + guided.failure)
  if (failures.length) lines.push('평가 오류: ' + failures.join(', '))
  if (outcome !== 'pending' && validation) {
    if (result.screen) {
      const { leaders, ids } = finalists(result.screen, offline, options)
      lines.push('## 다목적 탐색 · 중간 검증', '', '후보 ' + result.screen.config.strategies.length + '개 · 2회 반복 · 선발: ' + (ids.join(', ') || '없음'))
      for (const [goal, id] of Object.entries(leaders)) lines.push('- ' + goal + ': ' + id)
    }
    if (result.ablation) {
      const run = result.ablation
      const original = run.config.strategies[0]
      const before = measure(run, original)
      const groups = groupTrials(run).pairs
      lines.push('', '## 행동별 제거 실험 · ' + original, '', '다른 행동과의 상호작용은 분리하지 않았습니다. 자동 제거하지 않습니다.',
        '| 제거 행동 | 성공률 차이 | 토큰 차이 | 판단 |', '|---|---:|---:|---|')
      for (const variant of removals(original)) {
        const stats = pairedRates(groups, variant.id, original)
        const after = measure(run, variant.id)
        const tokens = offline || before.tokens === null || after.tokens === null ? null : after.tokens - before.tokens
        const verdict = stats.losses ? '유지' : tokens !== null && tokens < 0 ? '제거 검토' : '추가 검증'
        const caution = offline ? ' · 고정 응답' : stats.tasks.size < 8 ? ' · 표본 부족' : ''
        lines.push('| ' + [variant.changes[0], (100 * stats.delta).toFixed(1) + '%p', tokens ?? '미측정', verdict + caution].join(' | ') + ' |')
      }
      lines.push('')
    }
    const repeats = validation.config.repeats
    const names: Record<string, string> = { guided: '제안 기반', random: '무작위', tie: '동률' }
    lines.push('탐색 비교: ' + names[search], '', '## 독립 검증 · ' + holdout.length + '문제 × ' + repeats + '회', '')
    const total = holdout.length * repeats
    for (const id of validation.config.strategies) {
      const count = validation.records.filter(row => row.strategy === id && row.status === 'pass').length
      lines.push('- ' + id + ': ' + count + '/' + total + ' (' + (count / total * 100).toFixed(1) + '%)')
    }
    const candidate = recommended ?? ('provisional' in assessment ? assessment.provisional : undefined) ?? guided!.best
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
    if (confidence === 'promising' || confidence === 'insufficient') lines.push('추가 검증 필요: 표본 부족 또는 개선 불확실')
    lines.push('', '| 과제 | ' + reference + ' | ' + candidate + ' |', '|---|---:|---:|')
    for (const [id, t] of stats.tasks) lines.push('| ' + id + ' | ' + t.reference + '/' + repeats + ' | ' + t.candidate + '/' + repeats + ' |')
  }
  lines.splice(2, 0, '**' + decision + '**', '')
  return { alternatives: validation && outcome !== 'pending' ? frontier(validation, options.current ?? 'baseline', offline) : [], decision, recommended, incomplete: outcome === 'pending', markdown: lines.join(String.fromCharCode(10)) }
}
