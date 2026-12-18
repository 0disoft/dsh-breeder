import { randomUUID } from 'node:crypto'

type Metrics = { calls: number; tokens: number; ms: number }
type Pair = { full: Metrics; auto: Metrics; identical: boolean }
type Rating = 'both' | 'auto' | 'full' | 'neither'
type Row = Pair & { code: string; rating?: Rating }

function summarize(rows: Row[]) {
  if (!rows.length) return '이 세션의 프로젝트에 완료된 비교가 없어요.'
  const rated = rows.filter(row => row.rating)
  function line(side: 'auto' | 'full', label: string) {
    const wins = rated.filter(row => row.rating === 'both' || row.rating === side).length
    const quality = rated.length ? wins + '/' + rated.length + ' (' + (100 * wins / rated.length).toFixed(1) + '%)' : '미평가'
    const mean = (key: keyof Metrics) => (rows.reduce((sum, row) => sum + row[side][key], 0) / rows.length).toFixed(1)
    return label + ' · 사용자 평가 성공률 ' + quality + ' · 평균 ' + mean('calls') + '회 · ' + mean('tokens') + ' 토큰 · ' + mean('ms') + ' ms'
  }
  const total = rows.reduce((sum, row) => sum + row.full.tokens, 0)
  const saved = total - rows.reduce((sum, row) => sum + row.auto.tokens, 0)
  const pending = rows.filter(row => !row.rating)
  return [
    '최근 완료 비교 ' + rows.length + '건 · 평가 ' + rated.length + '건 · 동일 답변 ' + rows.filter(row => row.identical).length + '건',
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
    if (input === '--stats') return { kind: 'success' as const, text: summarize(rows) }
    if (input === '--clear') {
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
    return {
      summary: summarize(rows),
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
  return { add, command, snapshot, rate, clear: () => sessions.clear() }
}
