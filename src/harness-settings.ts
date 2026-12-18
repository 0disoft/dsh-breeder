import { basename, isAbsolute } from 'node:path'
import { settings, updatePreferences } from './management'
import { projectKey } from './project-state'
import { comparisonHistory, reviewKey } from './review-history'
import type { ManagerHost } from './manager-host'
import { defaults } from './default-policy'

type Peer = { id: string; principal: { kind: string } }
type Session = { header?: { cwd?: string } }
type Services = {
  connection: {
    admit(request: Request): { rejection: unknown } | { peer: Peer }
    browserPeer?: { id: string }
    fetch: { register(route: { path: string; methods: string[]; requestBody: string; fetch(request: Request): Promise<Response> }): () => void }
  }
  sessions: { get(id: string): Session | undefined }
  workingDirectory?: { get(session: Session): string | undefined }
  'connection.authentication'?: unknown
  deviceHub: { hasPresence(peer: Peer): boolean }
}
export type SettingsScope = {
  get<K extends keyof Services>(name: K): Services[K]
  inject(names: string[], callback: (host: SettingsScope) => void): void
  effect(setup: () => () => void): void
}

export type PromptStatus = { cwd: string; model?: string; source: string; strategy: string }
const method = 'dsh-breeder-settings'

export function projectSettings(root: string, cwd: string, payload: Record<string, unknown>, last?: PromptStatus) {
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
    policies: defaults.map(({ release, model, task, strategy }) => ({ release, model, task, strategy })),
    last: last?.cwd === cwd ? { model: last.model, source: last.source, strategy: last.strategy } : undefined,
  }
}

export function registerSettings(scope: SettingsScope, root: string, recent: Map<string, PromptStatus>, history = comparisonHistory(), manager?: ManagerHost) {
  function mount(host: SettingsScope, browser: (peer: Peer) => boolean) {
    const connection = host.get('connection')
    const sessions = host.get('sessions')
    host.effect(() => connection.fetch.register({
      path: '/api/' + method, methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        const admission = connection.admit(request)
        if ('rejection' in admission || admission.peer.principal.kind !== 'owner' || !browser(admission.peer))
          return new Response(null, { status: 403 })
        if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
          return new Response(null, { status: 415 })
        const envelope = await request.json().catch(() => null)
        if (envelope?.type !== 'client-request' || envelope.method !== method ||
            typeof envelope.rpcId !== 'string' || !envelope.rpcId || envelope.rpcId.length > 256)
          return new Response(null, { status: 400 })
        const { rpcId, payload } = envelope
        try {
          const id = payload?.sessionId
          const session = typeof id === 'string' && id.length > 0 && id.length <= 256 ? sessions.get(id) : undefined
          if (!session) throw Error('Missing session')
          const cwd = host.get('workingDirectory')?.get(session) ?? session.header?.cwd
          if (!cwd) throw Error('Missing project')
          if (manager && typeof payload.language === 'string' && ['en','ko','zh-Hans','es','fr','hi'].includes(payload.language)) {
            manager.languages.set(id, payload.language)
          }
          if (manager && payload.action === 'manager') {
            const value = await manager.call(id, cwd, payload.data, request.signal)
            return Response.json({ type: 'server-response', rpcId, result: { ok: true, value } })
          }
          const rating = payload.action === 'rate'
          const project = projectSettings(root, cwd, rating ? { action: 'read' } : payload, recent.get(id))
          const key = reviewKey(id, cwd)
          if (rating) {
            if (payload.key !== project.key) throw Error('Project changed')
            history.rate(key, payload.code, payload.previous, payload.rating)
          }
          const value = { ...project, comparisons: history.snapshot(key) }
          return Response.json({ type: 'server-response', rpcId, result: { ok: true, value } })
        } catch {
          return Response.json({ type: 'server-response', rpcId, result: { ok: false,
            error: { code: 'BREEDER_SETTINGS', message: '프로젝트를 확인하고 새로고침하세요.', details: {} } } })
        }
      },
    }))
  }
  if (scope.get('connection.authentication') !== undefined) {
    scope.inject(['connection', 'sessions', 'webServer', 'connection.authentication', 'deviceHub'], host => {
      const hub = host.get('deviceHub')
      mount(host, peer => hub.hasPresence(peer))
    })
  } else {
    const connection = scope.get('connection')
    mount(scope, peer => peer.id === connection.browserPeer?.id)
  }
}
