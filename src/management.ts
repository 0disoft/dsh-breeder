import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { active, type State } from './project-state'

export const modes = ['manual', 'observe', 'suggest', 'scheduled'] as const
export type Mode = typeof modes[number]
type Outcome = { revision: number; strategy: string; model: string; passed: boolean; at: number }
export type Preferences = { mode: Mode; retention: number; outcomes: Outcome[] }

export function preferences(root: string, key: string): Preferences {
  const file = join(root, 'manager', key + '.json')
  if (!existsSync(file)) return { mode: 'manual', retention: 90, outcomes: [] }
  const value = JSON.parse(readFileSync(file, 'utf8'))
  if (!modes.includes(value.mode) || ![7, 30, 90, 365].includes(value.retention) || !Array.isArray(value.outcomes)) throw Error('관리 설정 오류')
  return value
}

export function savePreferences(root: string, key: string, value: Preferences) {
  if (!modes.includes(value.mode) || ![7, 30, 90, 365].includes(value.retention)) throw Error('설정값을 확인하세요.')
  const dir = join(root, 'manager')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, randomUUID())
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600 })
  renameSync(temp, join(dir, key + '.json'))
}

export function addOutcome(value: Preferences, state: State, model: string, passed: boolean) {
  if (value.mode === 'manual' || typeof model !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(model) || typeof passed !== 'boolean') {
    throw Error('관찰 모드와 모델 ID를 확인하세요.')
  }
  value.outcomes.push({ revision: state.revision, strategy: active(state), model, passed, at: Date.now() })
}

// A model change or a rollback starts a new comparison. Do not pool unrelated projects.
export function trend(value: Preferences, state: State, model: string) {
  function sample(revision: number) {
    const rows = value.outcomes.filter(row => row.model === model && row.revision === revision)
    const passed = rows.filter(row => row.passed).length
    return { total: rows.length, passed, rate: rows.length ? passed / rows.length : null }
  }
  const current = sample(state.revision)
  const prior = sample(state.revision - 1)
  const decline = current.total >= 5 && prior.total >= 5 && 10 * (prior.passed * current.total - current.passed * prior.total) >= current.total * prior.total
  return { current, prior, decline, suggest: value.mode === 'suggest' && (decline || current.total - current.passed >= 3) }
}
