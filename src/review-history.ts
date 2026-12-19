import { randomUUID } from 'node:crypto'

import type { UsageSummary as Metrics, StopReason } from './review-budget'
type Pair = { single?: Metrics; draftSame?: boolean; full: Metrics; auto: Metrics; identical: boolean }
type Rating = 'both' | 'auto' | 'full' | 'neither'
type Row = Pair & { draftWin?: boolean; code: string; rating?: Rating }

function totals(rows: Row[]) {
  function side(name: 'full' | 'auto') {
    const sum = { calls: 0, tokens: 0, ms: 0, wins: 0 }
    for (const row of rows) {
      sum.calls += row[name].calls
      sum.tokens += row[name].tokens
      sum.ms += row[name].ms
      if (row.rating === 'both' || row.rating === name) sum.wins++
    }
    return sum
  }
  const single = { count: 0, rated: 0, wins: 0, tokens: 0, calls: 0, ms: 0 }
  for (const row of rows) {
    if (!row.single) continue
    single.count++
    single.tokens += row.single.tokens
    single.calls += row.single.calls
    single.ms += row.single.ms
    const result = row.draftSame || row.auto.calls === 1
      ? row.rating && (row.rating === 'both' || row.rating === 'auto') : row.draftWin
    if (result !== undefined) {
      single.rated++
      if (result) single.wins++
    }
  }
  const short = rows.filter(row => row.single && row.auto.calls === 1 && row.rating)
  const recommended = short.length >= 5 && short.every(row => row.rating !== 'full') &&
    short.some(row => row.rating === 'auto' || row.rating === 'both') &&
    short.reduce((sum, row) => sum + row.full.tokens - row.auto.tokens, 0) > 0
  return { single, recommended, count: rows.length, rated: rows.filter(row => row.rating).length,
    identical: rows.filter(row => row.identical).length, full: side('full'), auto: side('auto') }
}

function summarize(rows: Row[], metrics = totals(rows)) {
  if (!rows.length) return '이 세션의 프로젝트에 완료된 비교가 없어요.'
  const rated = metrics.rated
  function line(side: 'auto' | 'full' | 'single', label: string) {
    const rated = side === 'single' ? metrics.single.rated : metrics.rated
    const count = side === 'single' ? metrics.single.count : rows.length
    const wins = metrics[side].wins
    const quality = rated ? wins + '/' + rated + ' (' + (100 * wins / rated).toFixed(1) + '%)' : '미평가'
    const mean = (key: keyof Metrics) => (metrics[side][key] / count).toFixed(1)
    return label + ' · 사용자 평가 성공률 ' + quality + ' · 평균 ' + mean('calls') + '회 · ' + mean('tokens') + ' 토큰 · ' + mean('ms') + ' ms'
  }
  const total = metrics.full.tokens
  const saved = total - metrics.auto.tokens
  const pending = rows.filter(row => !row.rating)
  return [
    '최근 완료 비교 ' + rows.length + '건 · 평가 ' + rated + '건 · 동일 답변 ' + metrics.identical + '건',
    ...(metrics.single.count ? [line('single', '초안만')] : []),
    ...(metrics.recommended ? ['평가된 짧은 변환에는 조건부 검토를 권장합니다'] : []),
    line('full', '항상 검토'), line('auto', '조건부 검토'),
    '실제 사용 ' + total + ' 토큰 · 조건부 선택 시 절감 ' + saved + ' 토큰' +
      (total ? ' (' + (100 * saved / total).toFixed(1) + '%)' : ''),
    ...(pending.length ? ['최근 미평가 코드 · ' + pending.slice(-5).map(row => row.code).join(', ')] : []),
  ].join('\n')
}

export function reviewKey(id: string, cwd: string) {
  return JSON.stringify([id, cwd])
}

export function comparisonHistory() {
  const stops = new Map<string, (Metrics & { reason: StopReason })[]>()
  function interrupt(key: string, usage: Metrics, reason: StopReason) {
    const rows = stops.get(key) ?? []
    rows.push({ ...usage, reason })
    stops.delete(key)
    stops.set(key, rows.slice(-100))
    if (stops.size > 100) stops.delete(stops.keys().next().value!)
  }
  const sessions = new Map<string, Row[]>()
  function add(key: string, pair: Pair) {
    const rows = sessions.get(key) ?? []
    const code = randomUUID().slice(0, 8)
    rows.push({ ...pair, code })
    if (rows.length > 100) rows.shift()
    sessions.delete(key)
    sessions.set(key, rows)
    if (sessions.size > 100) sessions.delete(sessions.keys().next().value!)
    return code
  }
  function command(key: string, input: string) {
    const rows = sessions.get(key) ?? []
    if (input === '--stats') {
      const failures = stops.get(key) ?? []
      const lines = failures.slice(-5).map(row => [row.reason, row.calls + '회', row.tokens + ' 토큰', row.ms + ' ms'].join(' · '))
      return { kind: 'success' as const, text: [summarize(rows), ...(lines.length ? ['중단된 실행 · ' + failures.length, ...lines] : [])].join('\n') }
    }
    if (/^--draft(?:\s|$)/.test(input)) {
      const [, code, verdict, extra] = input.split(/\s+/)
      const row = rows.find(item => item.code === code)
      if (!row?.single || row.draftSame || row.auto.calls === 1 || extra || !['pass','fail'].includes(verdict))
        return { kind: 'error' as const, text: '/breeder review --draft <code> pass|fail' }
      row.draftWin = verdict === 'pass'
      return { kind: 'success' as const, text: summarize(rows) }
    }
    if (input === '--clear') {
      stops.delete(key)
      sessions.delete(key)
      return { kind: 'success' as const, text: '현재 세션의 프로젝트 비교 통계를 지웠어요.' }
    }
    if (!/^--rate(?:\s|$)/.test(input)) return
    const [, code, rating, extra] = input.split(/\s+/)
    const row = rows.find(item => item.code === code)
    if (!row || extra || !(rating === 'both' || rating === 'full' || rating === 'auto' || rating === 'neither'))
      return { kind: 'error' as const, text: '/breeder review --rate 비교코드 both|full|auto|neither' }
    if (row.identical && (rating === 'auto' || rating === 'full'))
      return { kind: 'error' as const, text: '동일한 답변은 both 또는 neither로 평가하세요.' }
    row.rating = rating
    return { kind: 'success' as const, text: summarize(rows) }
  }
  function snapshot(key: string) {
    const rows = sessions.get(key) ?? []
    const metrics = totals(rows)
    return {
      interrupted: stops.get(key)?.slice() ?? [], metrics, summary: summarize(rows, metrics),
      rows: rows.slice().reverse().map(({ code, rating, identical, full, auto }) => ({
        code, rating: rating ?? null, identical, fullTokens: full.tokens, autoTokens: auto.tokens,
      })),
    }
  }
  function rate(key: string, code: unknown, previous: unknown, rating: unknown) {
    const row = sessions.get(key)?.find(item => item.code === code)
    if (!row || (row.rating ?? null) !== previous || typeof rating !== 'string' ||
        !['both', 'neither', 'auto', 'full'].includes(rating)) throw Error('Invalid or stale rating')
    if (command(key, '--rate ' + row.code + ' ' + rating)?.kind !== 'success') throw Error('Invalid rating')
  }
  return { add, command, snapshot, rate, interrupt, clear() { sessions.clear(); stops.clear() } }
}
