import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { active, commitState, digest, type State } from './project-state'
import { versions } from './versions'

export function chatModelKey(model?: string, provider?: string) {
  if (typeof model !== 'string' || !model.trim()) return
  // Custom model IDs can contain spaces or @. Keep them distinct from approved model keys.
  return modelKey(model, provider) ?? 'custom@' + digest(JSON.stringify([provider, model]))
}

export function modelKey(model?: string, provider?: string) {
  if (typeof model !== 'string' || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(model)) return
  if (provider === undefined) return model
  if (typeof provider === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(provider)) return provider + '@' + model
}

export function caseDigest(root: string, key: string) {
  const path = join(root, 'cases', key + '.jsonl')
  return digest(existsSync(path) ? readFileSync(path,'utf8') : '')
}

export function available(root: string, state: State) {
  if (!state.library?.length) return []
  const cases = caseDigest(root,state.key)
  return state.library.filter(item => {
    if (item.revokedAt || item.scope !== state.key || item.cases !== cases ||
        JSON.stringify(item.versions) !== JSON.stringify(versions)) return false
    try { return active({...state, stack:[item]}) === item.id } catch { return false }
  })
}

export function policyFor(root: string, state: State, model: string | undefined, goal = process.env.BREEDER_GOAL) {
  const policy = state.policies?.slice().reverse().find(p => p.model === model && (!goal || p.goal === goal))
  if (!policy) return
  return available(root,state).find(item => item.evidence === policy.evidence && item.model === model && item.goal === policy.goal)
}

export function updateLibrary(root: string, state: State, evidence: string, operation: string) {
  const library = state.library ?? []
  const item = library.find(a => a.evidence === evidence)
  if (!item || item.revokedAt) throw Error('승인 상태를 다시 확인하세요.')
  const policies = (state.policies ?? []).filter(p => p.evidence !== evidence)
  if (operation === 'revoke') {
    const remaining = state.stack.filter(s => s.evidence !== evidence)
    const revoked = library.map(a => a === item ? {...a, revokedAt:new Date().toISOString()} : a)
    return commitState(root,state,remaining,false,{library:revoked, policies, kind:'revoke'})
  }
  if (operation === 'assign') {
    if (!available(root,state).includes(item) || !item.model.includes('@')) throw Error('현재 조건에서 다시 검증하세요.')
    const next = policies.filter(p => p.model !== item.model || p.goal !== item.goal)
    next.push({model:item.model, goal:item.goal, evidence})
    return commitState(root,state,state.stack,false,{library, policies:next, kind:'policy'})
  }
  if (operation !== 'unset' || policies.length === (state.policies ?? []).length) throw Error('선택 정책을 확인하세요.')
  return commitState(root,state,state.stack,false,{library, policies, kind:'policy'})
}
