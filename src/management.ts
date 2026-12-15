import { appendFileSync, existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { categories, stop, type Comparison } from './live'
import { randomUUID } from 'node:crypto'
import { active, deployment, type State } from './project-state'

export const modes = ['manual', 'observe', 'suggest', 'scheduled'] as const
export type Mode = typeof modes[number]
export type Status = 'success' | 'failure' | 'partial' | 'unknown' | 'cancelled'
export type Outcome = {
  group?: string; comparison?: string; routed?: string; category?: string
  deployment?: string; revision: number; strategy: string; model: string; passed?: boolean; at: number
  id?: string; status?: Status; source?: 'manual' | 'session' | 'confirmed'
  reason?: 'completed' | 'aborted' | 'error' | 'max-tokens' | 'blocked' | 'unknown'
  hash?: string; durationMs?: number; tokens?: number | null; tools?: number; toolErrors?: number
}
export type Preferences = { consentId?: string; comparisons?: Comparison[]; routing?: boolean; scheduledHash?: string; auto?: boolean; mode: Mode; retention: number; outcomes: Outcome[] }

export function preferences(root: string, key: string): Preferences {
  const file = join(root, 'manager', key + '.json')
  if (!existsSync(file)) return { mode: 'manual', retention: 90, outcomes: [] }
  const value = JSON.parse(readFileSync(file, 'utf8'))
  const log = join(root,'manager',key + '.jsonl')
  if (existsSync(log)) value.outcomes = readFileSync(log,'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  value.outcomes ??= []
  if (!modes.includes(value.mode) || ![7, 30, 90, 365].includes(value.retention) || !Array.isArray(value.outcomes)) throw Error('관리 설정 오류')
  return value
}

export function savePreferences(root: string, key: string, value: Preferences) {
  if (!modes.includes(value.mode) || ![7, 30, 90, 365].includes(value.retention)) throw Error('설정값을 확인하세요.')
  const dir = join(root, 'manager')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, randomUUID())
  const { outcomes, ...settings } = value
  const log = join(dir,key + '.jsonl')
  const lines = outcomes.map(row => JSON.stringify(row) + '\n').join('')
  const prior = existsSync(log) ? readFileSync(log,'utf8') : ''
  if (lines !== prior) {
    if (lines.startsWith(prior)) appendFileSync(log, lines.slice(prior.length), { mode: 0o600 })
    else {
      writeFileSync(temp, lines, { mode: 0o600 })
      renameSync(temp, log)
    }
  }
  const file = join(dir, key + '.json')
  if (existsSync(file) && readFileSync(file,'utf8') === JSON.stringify(settings)) return
  writeFileSync(temp, JSON.stringify(settings), { mode: 0o600 })
  renameSync(temp, join(dir, key + '.json'))
}

// Both the desktop plugin and the manager can write to the same scope.
export function updatePreferences(root: string, key: string, change: (value: Preferences) => void) {
  const dir = join(root, 'manager')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = join(dir, key + '.lock')
  writeFileSync(lock, '', { flag: 'wx' })
  try {
    const value = preferences(root, key)
    const prior = enabled(value)
    change(value)
    if (prior !== enabled(value)) value.consentId = randomUUID()
    if (!enabled(value)) for (const test of value.comparisons ?? []) stop(test, '관찰 동의 해제')
    savePreferences(root, key, value)
    return value
  } finally { unlinkSync(lock) }
}

export function enabled(value: Preferences) {
  return value.auto === true && (value.mode === 'observe' || value.mode === 'suggest')
}

export function confirmOutcome(value: Preferences, id: string, status: Status, category?: string) {
  const row = value.outcomes.find(item => item.id === id && item.source === 'session')
  if (!id || !row || row.status === 'cancelled' || !['success', 'failure', 'partial'].includes(status)) {
    throw Error('이미 처리했거나 확인할 수 없는 결과입니다.')
  }
  if (status === 'failure' && category !== undefined) {
    if (!categories.includes(category)) throw Error('실패 유형을 확인하세요.')
    row.category = category
  }
  row.status = status
  row.source = 'confirmed'
  if (status !== 'partial') row.passed = status === 'success'
}

export function addOutcome(value: Preferences, state: State, model: string, passed: boolean) {
  if (value.mode === 'manual' || typeof model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(model) || typeof passed !== 'boolean') {
    throw Error('관찰 모드와 모델 ID를 확인하세요.')
  }
  value.outcomes.push({ source: 'manual', deployment: deployment(state), status: passed ? 'success' : 'failure', revision: state.revision, strategy: active(state), model, passed, at: Date.now() })
}

// A model change or a rollback starts a new comparison. Do not pool unrelated projects.
export function trend(value: Preferences, state: State, model: string) {
  function sample(revision: number) {
    const expected = revision === state.revision ? deployment(state) : state.history?.at(-2)?.deployment ?? deployment({ key: state.key, revision: 0, stack: [] })
    const rows = value.outcomes.filter(row => !row.comparison && !row.routed && row.model === model && row.revision === revision && (!state.history || row.deployment === expected))
    const known = rows.filter(row => typeof row.passed === 'boolean')
    const passed = known.filter(row => row.passed).length
    const turns = rows.filter(row => row.source === 'session' || row.source === 'confirmed')
    function median(key: 'tokens' | 'durationMs' | 'tools') {
      const values = turns.map(row => row[key]).filter((n): n is number => typeof n === 'number').sort((a,b) => a - b)
      const mid = Math.floor(values.length / 2)
      return values.length ? (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2 : null
    }
    const signals = {
      error: turns.filter(row => row.reason === 'error').length,
      limit: turns.filter(row => row.reason === 'max-tokens').length,
      tool: turns.filter(row => row.toolErrors).length,
    }
    return { total: known.length, passed, rate: known.length ? passed / known.length : null,
      unknown: rows.filter(row => row.status === 'unknown').length,
      cancelled: rows.filter(row => row.status === 'cancelled').length,
      partial: rows.filter(row => row.status === 'partial').length,
      tokenSamples: turns.filter(row => row.tokens != null).length,
      turns: turns.length, tokens: median('tokens'), durationMs: median('durationMs'), tools: median('tools'), signals }
  }
  const current = sample(state.revision)
  const prior = sample(state.revision - 1)
  const decline = current.total >= 5 && prior.total >= 5 && 10 * (prior.passed * current.total - current.passed * prior.total) >= current.total * prior.total
  const tokenSpike = current.tokenSamples >= 5 && prior.tokenSamples >= 5 && prior.tokens! > 0 && current.tokens! >= prior.tokens! * 1.3
  const target = state.stack.at(-2)?.id ?? 'baseline'
  const comparable = model && !model.startsWith('(') && state.stack.length > 0 &&
    value.outcomes.filter(row => !row.comparison && !row.routed && row.model === model && row.revision === state.revision - 1 && typeof row.passed === 'boolean').every(row => row.strategy === target)
  const restore = decline && comparable ? target : null
  return { current, prior, decline, tokenSpike, restore, suggest: value.mode === 'suggest' && (decline || tokenSpike || current.total - current.passed >= 3 || Object.values(current.signals).some(count => count >= 3)) }
}
