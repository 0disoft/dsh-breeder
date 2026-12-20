import { appendFileSync, existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { categories, stop, type Comparison } from './live'
import { randomUUID } from 'node:crypto'
import { strategies } from './strategy'
import { active, deployment, digest, type State } from './project-state'

export const modes = ['manual', 'observe', 'suggest', 'scheduled'] as const
export type Mode = typeof modes[number]
export type Status = 'success' | 'failure' | 'partial' | 'unknown' | 'cancelled'
export type Outcome = {
  taskType?: string; selectionReason?: string; policy?: string
  group?: string; comparison?: string; routed?: string; category?: string
  deployment?: string; revision: number; strategy: string; model: string; passed?: boolean; at: number
  id?: string; status?: Status; source?: 'manual' | 'session' | 'confirmed'
  reason?: 'completed' | 'aborted' | 'error' | 'max-tokens' | 'blocked' | 'unknown'
  inputTokens?: number; outputTokens?: number
  toolMetrics?: import('./tool-metrics').ToolMetrics
  hash?: string; durationMs?: number; tokens?: number | null; tools?: number; toolErrors?: number
}
export type Preferences = { recordTools?: boolean; defaultsEnabled?: boolean; consentId?: string; comparisons?: Comparison[]; routing?: boolean; scheduledHash?: string; auto?: boolean; mode: Mode; retention: number; outcomes: Outcome[] }

export function settings(root: string, key: string): Preferences {
  return readPreferences(root,key,false)
}

const sharedKey = 'shared-defaults'

export function defaultPreferences(root: string, pref: Preferences) {
  const shared = settings(root, sharedKey).defaultsEnabled ?? true
  const override = pref.defaultsEnabled ?? null
  return { shared, override, enabled: override ?? shared }
}

export function changeDefaults(root: string, key: string, data: Record<string, unknown>) {
  return locked(root, sharedKey, () => locked(root, key, () => {
    const pref = preferences(root, key)
    const current = defaultPreferences(root, pref)
    const shared = settings(root, sharedKey)
    if (data.action === 'save') {
      if (typeof data.enabled !== 'boolean') throw Error('Invalid settings')
      if (data.previous !== current.enabled) throw Error('Stale settings')
      pref.defaultsEnabled = data.enabled
    } else {
      if (data.previousShared !== current.shared || data.previousOverride !== current.override)
        throw Error('Stale settings')
      if (data.action === 'shared' && typeof data.enabled === 'boolean') {
        shared.defaultsEnabled = data.enabled
      } else if (data.action === 'override' && (data.enabled === null || typeof data.enabled === 'boolean')) {
        if (data.enabled === null) delete pref.defaultsEnabled
        else pref.defaultsEnabled = data.enabled
      } else if (data.action === 'restore') {
        delete shared.defaultsEnabled
        delete pref.defaultsEnabled
      } else throw Error('Invalid settings')
    }
    const sharedChanged = (shared.defaultsEnabled ?? true) !== current.shared
    if (sharedChanged) savePreferences(root, sharedKey, shared)
    try {
      if ((pref.defaultsEnabled ?? null) !== current.override) savePreferences(root, key, pref)
    } catch (error) {
      if (sharedChanged) savePreferences(root, sharedKey, { ...shared, defaultsEnabled: current.shared })
      throw error
    }
    return pref
  }))
}

export function preferences(root: string, key: string): Preferences {
  return readPreferences(root,key,true)
}

export type Confirmation = { confirm: string; status: Status; category?: string }
export function readEvents(text: string, add: (row: Outcome) => void, confirm: (event: Confirmation) => void) {
  for (const line of text.split('\n')) {
    if (!line) continue
    const event = JSON.parse(line)
    if ('confirm' in event) confirm(event)
    else add(event)
  }
}

function readPreferences(root: string, key: string, includeLog: boolean): Preferences {
  const file = join(root, 'manager', key + '.json')
  if (!existsSync(file)) return { mode: 'manual', retention: 90, outcomes: [] }
  const value = JSON.parse(readFileSync(file, 'utf8'))
  const log = join(root,'manager',key + '.jsonl')
  if (includeLog && existsSync(log)) {
    value.outcomes = []
    const byId = new Map<string,Outcome>()
    readEvents(readFileSync(log,'utf8'), row => {
      value.outcomes.push(row)
      if (row.id) byId.set(row.id,row)
    }, event => {
      const row = byId.get(event.confirm)
      if (!row) throw Error('Missing observation')
      confirmOutcome({ ...value, outcomes: [row] },event.confirm,event.status,event.category)
    })
  }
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

// Serialize appends, confirmations and compaction with the same cross-process lock.
function locked<T>(root: string, key: string, action: (log: string) => T) {
  const dir = join(root, 'manager')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = join(dir, key + '.lock')
  writeFileSync(lock, '', { flag: 'wx' })
  try { return action(join(dir,key + '.jsonl')) }
  finally { unlinkSync(lock) }
}

type RouteScope = Pick<Comparison, 'model' | 'deployment'>

export function appendOutcome(root: string, key: string, change: (value: Preferences) => void, scope?: RouteScope) {
  locked(root,key,log => {
    const value = routingSettings(root,key,scope)
    const count = value.outcomes.length
    change(value)
    if (value.outcomes.length === count + 1) {
      appendFileSync(log, JSON.stringify(value.outcomes.at(-1)) + '\n', { mode: 0o600 })
    }
  })
}

export function routingSettings(root: string, key: string, scope?: RouteScope) {
  const pref = settings(root,key)
  // Routed decisions must still verify the complete evidence, including late confirmations.
  const needsEvidence = pref.comparisons?.some(test => test.mode === 'route' &&
    (!scope || (test.model === scope.model && test.deployment === scope.deployment)))
  return needsEvidence ? preferences(root,key) : pref
}

export function recordConfirmation(root: string, key: string, id: string, status: Status, category?: string,
  lookup: (root: string, key: string, id: string) => Preferences = preferences) {
  locked(root,key,log => {
    confirmOutcome(lookup(root,key,id),id,status,category)
    appendFileSync(log, JSON.stringify({ confirm:id, status, category }) + '\n', { mode: 0o600 })
  })
}

export function updatePreferences(root: string, key: string, change: (value: Preferences) => void) {
  return locked(root,key,() => {
    const value = preferences(root, key)
    const prior = enabled(value)
    const tools = value.recordTools === true
    change(value)
    if (!enabled(value)) delete value.recordTools
    if (prior !== enabled(value) || tools !== (value.recordTools === true)) value.consentId = randomUUID()
    if (!enabled(value)) for (const test of value.comparisons ?? []) stop(test, '관찰 동의 해제')
    savePreferences(root, key, value)
    return value
  })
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
  if (value.mode === 'manual' || typeof model !== 'string' || !/^(?:[a-zA-Z0-9._-]{1,80}@)?[a-zA-Z0-9._:/-]{1,160}$/.test(model) || typeof passed !== 'boolean') {
    throw Error('관찰 모드와 모델 ID를 확인하세요.')
  }
  value.outcomes.push({ source: 'manual', deployment: deployment(state), status: passed ? 'success' : 'failure', revision: state.revision, strategy: active(state), model, passed, at: Date.now() })
}

// A model change or a rollback starts a new comparison. Do not pool unrelated projects.
export function outcomeGroups(rows: Outcome[], model: string) {
  type Group = {
    model: string; taskType: string; strategy: string; hash: string; revision: number
    experiment?: string; deployment: string; total: number; confirmed: number; passed: number
    partial: number; unrated: number; interrupted: number; direct: boolean
  }
  const groups = new Map<string, Group>()
  let excluded = 0
  for (const row of rows) {
    if (row.model !== model) continue
    const { taskType, strategy, hash, revision, deployment, comparison, policy, routed } = row
    if (!model || model.startsWith('(') || !taskType || !strategy || !hash || !deployment ||
        !Number.isSafeInteger(revision) || !['session','confirmed'].includes(row.source ?? '')) {
      excluded++
      continue
    }
    const key = JSON.stringify([taskType,strategy,hash,revision,deployment,comparison,policy,routed])
    const entry: Group = groups.get(key) ?? {
      model, taskType, strategy, hash, revision, deployment, experiment: comparison,
      direct: !comparison && !policy && !routed,
      total: 0, confirmed: 0, passed: 0, partial: 0, unrated: 0, interrupted: 0,
    }
    entry.total++
    if (row.source === 'confirmed' && typeof row.passed === 'boolean') {
      entry.confirmed++
      if (row.passed) entry.passed++
    } else if (row.status === 'partial') entry.partial++
    else if (row.status === 'cancelled' || ['error','max-tokens','blocked','aborted'].includes(row.reason ?? '')) entry.interrupted++
    else entry.unrated++
    groups.set(key, entry)
  }
  return { groups: [...groups.values()].reverse(), excluded }
}

function successRateDeclined(priorPassed: number, priorTotal: number, currentPassed: number, currentTotal: number) {
  const minimumSamples = 5
  if (priorTotal < minimumSamples || currentTotal < minimumSamples) return false
  // Compare the 10 percentage point boundary without rounding either success rate.
  return 10 * (priorPassed * currentTotal - currentPassed * priorTotal) >= priorTotal * currentTotal
}

export function matchedDecline(groups: ReturnType<typeof outcomeGroups>['groups'], state: State) {
  const current = state.stack.at(-1)
  const target = state.stack.at(-2)?.id ?? 'baseline'
  if (!current || !Object.hasOwn(strategies,current.id) || !Object.hasOwn(strategies,target)) return false
  const prior = state.history?.at(-2)?.deployment ?? deployment({key:state.key,revision:0,stack:[]})
  const comparable = groups.filter(g => g.direct)
  const previous = comparable.filter(g => g.deployment === prior && g.revision === state.revision - 1 &&
    g.strategy === target && g.hash === digest(strategies[target]))
  return comparable.some(now => now.deployment === deployment(state) && now.revision === state.revision &&
    now.strategy === current.id && now.hash === current.hash && now.hash === digest(strategies[current.id]) &&
    previous.some(prev => prev.model === now.model && prev.taskType === now.taskType &&
      successRateDeclined(prev.passed, prev.confirmed, now.passed, now.confirmed)))
}

export function trend(value: Preferences, state: State, model: string) {
  function sample(revision: number) {
    const expected = revision === state.revision ? deployment(state) : state.history?.at(-2)?.deployment ?? deployment({ key: state.key, revision: 0, stack: [] })
    const rows = value.outcomes.filter(row => !row.policy && !row.comparison && !row.routed && row.model === model && row.revision === revision && (!state.history || row.deployment === expected))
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
    const completed = turns.filter(row => row.reason === 'completed' && row.tokens != null && row.durationMs != null &&
      row.inputTokens != null && row.outputTokens != null && row.inputTokens + row.outputTokens === row.tokens)
    const mean = (key:'inputTokens'|'outputTokens'|'durationMs') => completed.reduce((sum,r) => sum + r[key]!,0) / completed.length
    const usage = completed.length >= 5 ? { count:completed.length, input:mean('inputTokens'), output:mean('outputTokens'), ms:mean('durationMs') } : null
    return { usage, total: known.length, passed, rate: known.length ? passed / known.length : null,
      unknown: rows.filter(row => row.status === 'unknown').length,
      cancelled: rows.filter(row => row.status === 'cancelled').length,
      partial: rows.filter(row => row.status === 'partial').length,
      tokenSamples: turns.filter(row => row.tokens != null).length,
      turns: turns.length, tokens: median('tokens'), durationMs: median('durationMs'), tools: median('tools'), signals }
  }
  const current = sample(state.revision)
  const prior = sample(state.revision - 1)
  const decline = successRateDeclined(prior.passed, prior.total, current.passed, current.total)
  const tokenSpike = current.tokenSamples >= 5 && prior.tokenSamples >= 5 && prior.tokens! > 0 && current.tokens! >= prior.tokens! * 1.3
  const target = state.stack.at(-2)?.id ?? 'baseline'
  const comparable = model && !model.startsWith('(') && state.stack.length > 0 &&
    value.outcomes.filter(row => !row.policy && !row.comparison && !row.routed && row.model === model && row.revision === state.revision - 1 && typeof row.passed === 'boolean').every(row => row.strategy === target)
  const restore = decline && comparable ? target : null
  return { current, prior, decline, tokenSpike, restore, suggest: value.mode === 'suggest' && (decline || tokenSpike || current.total - current.passed >= 3 || Object.values(current.signals).some(count => count >= 3)) }
}

// Use only the current deployment and selected model. Never schedule paid work here.
export function recheckReasons(pref: Preferences, state: State, model: string, summary: ReturnType<typeof trend>, cases: string, now = Date.now()) {
  const reasons: string[] = []
  if (pref.mode !== 'suggest') return reasons
  const approval = state.library?.find(item => item.evidence === state.stack.at(-1)?.evidence && !item.revokedAt)
  if (approval && approval.cases !== cases) reasons.push('프로젝트 검증 사례 변경')
  if (approval && now - Date.parse(approval.verifiedAt) >= 90 * 86400000) reasons.push('검증 후 90일 경과')
  const rows = pref.outcomes.filter(row => row.model === model && row.deployment === deployment(state) &&
    row.revision === state.revision && !row.policy && !row.routed && !row.comparison)
  if (approval && model && model !== approval.model && !model.startsWith('(') &&
      rows.some(row => row.source === 'session' || row.source === 'confirmed')) reasons.push('승인 당시와 공급자 또는 모델 ID가 다름')
  if (summary.decline) reasons.push('성공률 10%p 이상 하락')
  if (summary.tokenSpike) reasons.push('토큰 중앙값 30% 이상 증가')
  for (const category of categories) {
    const count = rows.filter(row => row.category === category && row.status === 'failure').length
    if (count >= 3) reasons.push(category + ' ' + count + '회')
  }
  if (!reasons.length && summary.suggest) reasons.push('작업 실패 또는 오류 반복')
  return reasons
}
