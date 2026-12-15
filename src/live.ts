import { available } from './library'
import { createHmac, randomUUID } from 'node:crypto'
import { active, deployment, digest, type State } from './project-state'
import type { Outcome, Preferences } from './management'

export type Comparison = {
  evidence?: string; secret?: string; stoppedAt?: number; stopReason?: string
  id: string; deployment: string; model: string; percent: number
  control: string; candidate: string; mode: 'compare' | 'route' | 'stopped'
}
export const categories = ['요구사항 누락','기존 동작 변경','예외 처리 누락','출력 형식 오류','검증 미실행','도구 반복','토큰 과다','기타']

// Only surviving approvals in this scope are eligible. A rollback invalidates all assignments.
export function alternative(state: State, root?: string, model?: string, evidence?: string) {
  if (evidence) {
    if (!root) return
    const item = available(root,state).find(a => a.evidence === evidence && a.model === model)
    return item && item.id !== active(state) ? item.id : undefined
  }
  if (state.stack.length < 2) return
  const candidate = active({ ...state, stack: state.stack.slice(0,-1) })
  const prior = state.stack.at(-2)!
  if (state.library?.some(item => item.evidence === prior.evidence)) {
    if (!root || !available(root,state).some(item => item.evidence === prior.evidence && item.model === model)) return
  }
  if (candidate !== active(state)) return candidate
}
export const target = 30
export function stop(test: Comparison, reason: string) {
  if (test.mode === 'stopped') return
  test.mode = 'stopped'
  test.stopReason = reason
  test.stoppedAt = Date.now()
}

function confirmed(row: Outcome) {
  return row.source === 'confirmed' && typeof row.passed === 'boolean'
}
function sample(rows: Outcome[]) {
  const known = rows.filter(confirmed)
  const passed = known.filter(row => row.passed).length
  const total = known.length
  const cancelled = rows.filter(row => row.status === 'cancelled').length
  const missing = rows.length - total
  return { passed, total, rate: total ? passed / total : null, sessions: rows.length,
    unknown: rows.filter(row => row.status === 'unknown').length, cancelled, missing }
}

// Fixed cohort: first recorded turn from each of the first 30 sessions per arm.
// Bound the difference with Hoeffding, assigning missing labels both extremes.
export function summarize(pref: Preferences, test: Comparison) {
  const seen = new Set<string>()
  const control: Outcome[] = [], candidate: Outcome[] = []
  for (const row of pref.outcomes) {
    if (row.comparison !== test.id || row.deployment !== test.deployment || row.model !== test.model ||
        !row.group || seen.has(row.group) || !['session','confirmed'].includes(row.source ?? '')) continue
    const arm = row.strategy === test.control ? control : row.strategy === test.candidate ? candidate : undefined
    if (!arm || arm.length >= target) continue
    seen.add(row.group)
    arm.push(row)
  }
  const a = sample(control), b = sample(candidate)
  const ready = !!test.secret && a.sessions === target && b.sessions === target
  const margin = Math.sqrt(Math.log(40) / target)
  const interval = ready ? {
    lower: Math.max(-1, (b.passed - a.passed - a.missing) / target - margin),
    upper: Math.min(1, (b.passed + b.missing - a.passed) / target + margin),
  } : null
  const balanced = a.missing <= 6 && b.missing <= 6 && Math.abs(a.missing - b.missing) <= 3 &&
    Math.abs(a.cancelled - b.cancelled) <= 3
  const eligible = !!interval && interval.lower > 0 && balanced &&
    10 * (b.passed * a.total - a.passed * b.total) >= a.total * b.total
  return { a, b, ready, eligible, interval, balanced, target, legacy: !test.secret }
}

function metrics(rows: Outcome[]) {
  const tokens = rows.flatMap(r => r.tokens == null ? [] : [r.tokens]).sort((a,b) => a-b)
  const times = rows.flatMap(r => r.durationMs == null ? [] : [r.durationMs]).sort((a,b) => a-b)
  const tools = rows.reduce((sum,r) => sum + (r.tools ?? 0), 0)
  const errors = rows.reduce((sum,r) => sum + (r.toolErrors ?? 0), 0)
  return { ...sample(rows),
    tokens: tokens.length >= 10 ? (tokens[Math.floor((tokens.length-1)/2)] + tokens[Math.floor(tokens.length/2)]) / 2 : null,
    p95: times.length >= 10 ? times[Math.ceil(times.length * .95)-1] : null,
    toolRate: tools >= 10 ? errors / tools : null,
    incomplete: rows.length >= 10 ? rows.filter(r => r.status === 'partial' || ['aborted','error','max-tokens','blocked'].includes(r.reason ?? '')).length / rows.length : null }
}

export function monitor(pref: Preferences, test: Comparison) {
  const rows = pref.outcomes.filter(r => r.model === test.model && r.deployment === test.deployment &&
    r.strategy === test.candidate && (r.source === 'session' || r.source === 'confirmed'))
  const before = metrics(rows.filter(r => r.comparison === test.id))
  const current = metrics(rows.filter(r => r.routed === test.id).slice(-30))
  const alerts: string[] = []
  if (before.total >= 10 && current.total >= 10 && before.rate! - current.rate! >= .1 - Number.EPSILON) alerts.push('성공률 하락')
  for (const [key,label] of [['tokens','토큰 중앙값'],['p95','P95 시간']] as const) {
    const base = before[key], now = current[key]
    if (base !== null && base > 0 && now !== null && now >= base * 1.3) alerts.push(label + ' 증가')
  }
  for (const [key,label] of [['toolRate','도구 오류율'],['incomplete','미완료율']] as const) {
    const base = before[key], now = current[key]
    if (base !== null && now !== null && now - base >= .1 - Number.EPSILON) alerts.push(label + ' 증가')
  }
  return { before, current, alerts }
}
export function configure(pref: Preferences, state: State, model: string, action: string, id?: string, percent?: number, root?: string, evidence?: string) {
  const tests = pref.comparisons ??= []
  const prior = tests.find(t => t.model === model && t.mode !== 'stopped' && t.deployment === deployment(state))
  if (action === 'stop') {
    if (!prior || prior.id !== id) throw Error('비교 상태가 변경됐습니다.')
    stop(prior, '사용자 중단')
    return
  }
  const candidate = alternative(state,root,model,action === 'route' ? prior?.evidence : evidence)
  if (!candidate || !pref.auto || !['observe','suggest'].includes(pref.mode) || typeof model !== 'string' ||
      !/^[a-zA-Z0-9._:@/-]{1,241}$/.test(model) || !pref.outcomes.some(row => row.model === model && row.source !== 'manual')) {
    throw Error('실제 관찰 모델과 서로 다른 승인 전략 두 개가 필요합니다.')
  }
  if (action === 'route') {
    if (!prior || prior.id !== id || prior.mode !== 'compare' || !summarize(pref,prior).eligible) throw Error('비교 근거가 부족합니다.')
    prior.mode = 'route'
    return
  }
  if (action !== 'start' || prior || !percent || ![10,25,50].includes(percent)) throw Error('비교 조건을 확인하세요.')
  tests.push({ evidence, secret: randomUUID(), id: randomUUID(), model, percent, deployment: deployment(state), mode: 'compare', control: active(state), candidate })
}

export function assignment(pref: Preferences, state: State, session: string, model?: string, root?: string) {
  if (!model || !pref.auto || !['observe','suggest'].includes(pref.mode)) return
  const test = pref.comparisons?.find(t => t.model === model && t.deployment === deployment(state) && t.mode !== 'stopped')
  if (!test || test.control !== active(state)) return
  const candidate = alternative(state,root,model,test.evidence)
  if (!candidate || candidate !== test.candidate) return
  if (!test.secret || (test.mode === 'route' && !summarize(pref,test).eligible)) return
  const group = createHmac('sha256', test.secret).update(session).digest('hex')
  const bucket = parseInt(digest(test.id + ':' + session).slice(0,8),16) / 0x100000000
  const useCandidate = test.mode === 'route' || bucket < test.percent / 100
  return { group, id: test.id, model, mode: test.mode, strategy: useCandidate ? candidate : active(state) }
}
