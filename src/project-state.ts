import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Strategy } from './benchmark'
import { strategies } from './index'

export function digest(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

export const workTypes = ['bugfix', 'feature', 'refactor', 'docs']
export function projectKey(path: string, type?: string): string {
  const actual = realpathSync.native(path)
  if (!statSync(actual).isDirectory()) throw new Error('프로젝트 폴더가 필요합니다.')
  if (type !== undefined) {
    if (!workTypes.includes(type)) throw Error('Use --type bugfix, feature, refactor or docs')
    return digest(projectKey(path) + ':' + type)
  }
  return digest(process.platform === 'win32' ? actual.toLowerCase() : actual)
}

export function storage(demo: boolean) {
  return join(homedir(), '.dsh-breeder', demo ? 'demo' : 'projects')
}

export type Selection = { instruction?: string; id: Strategy; hash: string; evidence: string; approvedAt: string }
export type State = { key: string; revision: number; stack: Selection[] }

export function readState(root: string, key: string): State {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('잘못된 프로젝트 ID입니다.')
  const file = join(root, key + '.json')
  if (!existsSync(file)) return { key, revision: 0, stack: [] }
  const state: State = JSON.parse(readFileSync(file, 'utf8'))
  if (state.key !== key || !Number.isSafeInteger(state.revision) || state.revision < 1 || !Array.isArray(state.stack)) {
    throw new Error('프로젝트 설정을 확인하세요.')
  }
  return state
}

export function active(state: State): Strategy {
  if (!state.stack.length) return 'baseline'
  const entry = state.stack.at(-1)!
  if (!Object.hasOwn(strategies, entry.id) || digest(strategies[entry.id]) !== entry.hash ||
      (entry.id.startsWith('rule:') && entry.instruction !== strategies[entry.id])) {
    throw new Error('승인 당시 지시문과 현재 버전이 다릅니다. 복구가 필요합니다.')
  }
  return entry.id
}

export function commitState(root: string, before: State, stack: Selection[]) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const path = join(root, before.key + '.json')
  const lock = path + '.lock'
  const temp = path + '.' + randomUUID()
  writeFileSync(lock, '', { flag: 'wx' })
  try {
    if (JSON.stringify(readState(root, before.key)) !== JSON.stringify(before)) {
      throw new Error('다른 작업에서 설정을 바꿨습니다. 다시 비교하세요.')
    }
    const next = { key: before.key, revision: before.revision + 1, stack }
    active(next)
    writeFileSync(temp, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
    return next
  } finally {
    unlinkSync(lock)
    if (existsSync(temp)) unlinkSync(temp)
  }
}
