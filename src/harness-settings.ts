import { basename, isAbsolute } from 'node:path'
import { settings, updatePreferences } from './management'
import { projectKey } from './project-state'
import { comparisonHistory, reviewKey } from './review-history'
import type { ManagerHost } from './manager-host'
import { defaults } from './default-policy'

type Peer = { id: string; principal: { kind: string } }
type Session = { header?: { cwd?: string } }
type RpcResult = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; details: object } }
export type SettingsHandler = (endpoint: string, payload: Record<string, unknown>, signal: AbortSignal, peer: Peer) => Promise<RpcResult>
type Services = {
  connection: {
    rpc: { handle(channel: string, handler: SettingsHandler): () => void }
  }
  sessions: { get(id: string): Session | undefined }
  workingDirectory?: { get(session: Session): string | undefined }
}
export type SettingsScope = {
  get<K extends keyof Services>(name: K): Services[K]
  effect(setup: () => () => void): void
}

export type PromptStatus = { cwd: string; model?: string; source: string; strategy: string }
const method = 'dsh-breeder-settings'

function policies(catalog: typeof defaults) {
  return catalog.map(({ release, model, task, strategy }) => ({ release, model, task, strategy }))
}

export function projectSettings(root: string, cwd: string, payload: Record<string, unknown>, last?: PromptStatus, catalog = defaults) {
  if (!isAbsolute(cwd)) throw Error('Missing workspace')
  const key = projectKey(cwd)
  const read = payload.action === 'read'
  if (!read && (payload.action !== 'save' || payload.key !== key ||
      typeof payload.enabled !== 'boolean' || typeof payload.previous !== 'boolean')) throw Error('Invalid settings')
  const pref = read ? settings(root, key) : updatePreferences(root, key, value => {
    if ((value.defaultsEnabled ?? true) !== payload.previous) throw Error('Stale settings')
    value.defaultsEnabled = payload.enabled === true
  })
  return {
    key, project: basename(cwd) || cwd, enabled: pref.defaultsEnabled ?? true,
    policies: policies(catalog),
    last: last?.cwd === cwd ? { model: last.model, source: last.source, strategy: last.strategy } : undefined,
  }
}

export function registerSettings(scope: SettingsScope, root: string, recent: Map<string, PromptStatus>, history = comparisonHistory(), manager?: ManagerHost, catalog = defaults) {
  const sessions = scope.get('sessions')
  const connection = scope.get('connection')
  // Harness authenticates the transport and passes its peer directly to this channel.
  scope.effect(() => connection.rpc.handle('/dsh-breeder', async (endpoint, payload, signal, peer) => {
    if (endpoint !== method || peer?.principal?.kind !== 'owner') {
      return { ok: false, error: { code: 'BREEDER_FORBIDDEN', message: 'Owner session required', details: {} } }
    }
    try {
      if (payload?.action === 'catalog') return { ok: true, value: { policies: policies(catalog) } }
      if (payload?.action === 'client') {
        const { platform, status } = payload
        if ((platform !== 'desktop' && platform !== 'web') ||
            (status !== 'registered' && status !== 'loaded' && status !== 'failed')) throw Error('Invalid status')
        manager?.clients.set(platform, status)
        return { ok: true, value: null }
      }
      const id = payload?.sessionId
      if (typeof id !== 'string') throw Error('Invalid session')
      const session = id.length > 0 && id.length <= 256 ? sessions.get(id) : undefined
      const cwd = session && (scope.get('workingDirectory')?.get(session) ?? session.header?.cwd)
      if (!cwd || !isAbsolute(cwd)) {
        return { ok: false, error: { code: 'BREEDER_SESSION', message: 'Project session unavailable', details: {} } }
      }
      if (manager && typeof payload.language === 'string' && ['en','ko','zh-Hans','es','fr','hi'].includes(payload.language)) {
        manager.languages.set(id, payload.language)
      }
      if (manager && payload.action === 'manager') {
        const data = payload.data
        if (!data || typeof data !== 'object' || Array.isArray(data) || !('action' in data)) throw Error('Invalid manager request')
        const value = await manager.call(id, cwd, data, signal)
        return { ok: true, value }
      }
      const rating = payload.action === 'rate'
      const project = projectSettings(root, cwd, rating ? { action: 'read' } : payload, recent.get(id), catalog)
      const key = reviewKey(id, cwd)
      if (rating) {
        if (payload.key !== project.key) throw Error('Project changed')
        history.rate(key, payload.code, payload.previous, payload.rating)
      }
      const value = { ...project, comparisons: history.snapshot(key) }
      return { ok: true, value }
    } catch {
      return { ok: false, error: { code: 'BREEDER_SETTINGS', message: 'Check the project session and refresh.', details: {} } }
    }
  }))
}
