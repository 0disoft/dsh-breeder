import { randomUUID } from 'node:crypto'
import { active, deployment, digest, type State } from './project-state'
import type { Preferences } from './management'

export type Comparison = {
  id: string; deployment: string; model: string; percent: number
  control: string; candidate: string; mode: 'compare' | 'route' | 'stopped'
}
export const categories = ['요구사항 누락','기존 동작 변경','예외 처리 누락','출력 형식 오류','검증 미실행','도구 반복','토큰 과다','기타']

// Only surviving approvals in this scope are eligible. A rollback invalidates all assignments.
export function alternative(state: State) {
  if (state.stack.length < 2) return
  const candidate = active({ ...state, stack: state.stack.slice(0,-1) })
  if (candidate !== active(state)) return candidate
}
export function summarize(pref: Preferences, test: Comparison) {
  const rows = pref.outcomes.filter(row => row.comparison === test.id && row.deployment === test.deployment &&
    row.model === test.model && row.source === 'confirmed' && typeof row.passed === 'boolean')
  function count(strategy: string) {
    const group = rows.filter(row => row.strategy === strategy)
    const passed = group.filter(row => row.passed).length
    return { passed, total: group.length, rate: group.length ? passed / group.length : null }
  }
  const a = count(test.control), b = count(test.candidate)
  const ready = a.total >= 10 && b.total >= 10
  const eligible = ready && 10 * (b.passed * a.total - a.passed * b.total) >= a.total * b.total
  return { a, b, ready, eligible }
}
export function configure(pref: Preferences, state: State, model: string, action: string, id?: string, percent?: number) {
  const tests = pref.comparisons ??= []
  const prior = tests.find(t => t.model === model && t.mode !== 'stopped' && t.deployment === deployment(state))
  if (action === 'stop') {
    if (!prior || prior.id !== id) throw Error('비교 상태가 변경됐습니다.')
    prior.mode = 'stopped'
    return
  }
  const candidate = alternative(state)
  if (!candidate || !pref.auto || !['observe','suggest'].includes(pref.mode) || typeof model !== 'string' ||
      !/^[a-zA-Z0-9._:/-]{1,160}$/.test(model) || !pref.outcomes.some(row => row.model === model && row.source !== 'manual')) {
    throw Error('실제 관찰 모델과 서로 다른 승인 전략 두 개가 필요합니다.')
  }
  if (action === 'route') {
    if (!prior || prior.id !== id || prior.mode !== 'compare' || !summarize(pref,prior).eligible) throw Error('비교 근거가 부족합니다.')
    prior.mode = 'route'
    return
  }
  if (action !== 'start' || prior || !percent || ![10,25,50].includes(percent)) throw Error('비교 조건을 확인하세요.')
  tests.push({ id: randomUUID(), model, percent, deployment: deployment(state), mode: 'compare', control: active(state), candidate })
}

export function assignment(pref: Preferences, state: State, session: string, model?: string) {
  if (!model || !pref.auto || !['observe','suggest'].includes(pref.mode)) return
  const test = pref.comparisons?.find(t => t.model === model && t.deployment === deployment(state) && t.mode !== 'stopped')
  if (!test || test.control !== active(state) || test.candidate !== alternative(state)) return
  if (test.mode === 'route' && !summarize(pref,test).eligible) return
  const bucket = parseInt(digest(test.id + ':' + session).slice(0,8),16) / 0x100000000
  const useCandidate = test.mode === 'route' || bucket < test.percent / 100
  return { id: test.id, model, mode: test.mode, strategy: useCandidate ? alternative(state)! : active(state) }
}
