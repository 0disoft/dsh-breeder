import { basename, isAbsolute } from 'node:path'
import { planInstruction, selection } from './turns'
import { settings, defaultPreferences, changeDefaults } from './management'
import { projectKey } from './project-state'
import { comparisonHistory, reviewKey } from './review-history'
import type { ManagerHost } from './manager-host'
import { strategies } from './strategy'
import { defaults, candidatesFor, defaultFor, goals, type Preference } from './default-policy'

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

export type PromptStatus = { cwd: string; model?: string; source: string; strategy: string; task?: string }
const method = 'dsh-breeder-settings'

function policies(catalog: typeof defaults) {
  return catalog.map(({ release, model, task, strategy, evidence }) => ({
    release, model, task, strategy, instruction: strategies[strategy],
    report: evidence.report, pairedTasks: evidence.pairedTasks,
    baseline: evidence.baseline, candidate: evidence.candidate, elapsedMs: evidence.holdout?.elapsedMs,
  }))
}

export function projectSettings(root: string, cwd: string, payload: Record<string, unknown>, last?: PromptStatus, catalog = defaults, session?: string, preference: Preference = {}) {
  if (!isAbsolute(cwd)) throw Error('Missing workspace')
  const key = projectKey(cwd)
  if (payload.action !== 'read' && payload.key !== key) throw Error('Invalid settings')
  const pref = payload.action === 'read' ? settings(root, key) : changeDefaults(root, key, payload)
  const model = last?.cwd === cwd ? last.model : undefined
  const selected = process.env.BREEDER_TASK_TYPE || preference.task
  const state = selection(root, cwd, selected, model)
  const previewTask = selected || (last?.cwd === cwd ? last.task : undefined)
  const options = model ? candidatesFor(model, previewTask, catalog, 'chat') : []
  const winners = model && options.length > 0 ? goals.map(goal => defaultFor(model, previewTask, catalog, { goal }, 'chat')?.strategy) : []
  const { strategy, source, reason, task, scope } = planInstruction(root, state, session, model, previewTask, catalog, preference)
  return {
    key, project: basename(cwd) || cwd, ...defaultPreferences(root, pref),
    preference, fixedTask: !!process.env.BREEDER_TASK_TYPE,
    options: options.map(({ strategy, fingerprint }) => ({ strategy, fingerprint })),
    sameWinner: winners.length > 1 && new Set(winners).size === 1,
    preview: { model, strategy, source, reason, task, scope: scope ?? (state.key === key ? 'scopeProject' : 'scopeTask') },
    policies: policies(catalog),
    last: last?.cwd === cwd ? { model: last.model, source: last.source, strategy: last.strategy, ...(last.task ? {task:last.task} : {}) } : undefined,
  }
}

export function registerSettings(scope: SettingsScope, root: string, recent: Map<string, PromptStatus>, history = comparisonHistory(), manager?: ManagerHost, catalog = defaults, choices = new Map<string, Preference>()) {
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
      const key = reviewKey(id, cwd)
      const choosing = payload.action === 'choose'
      let preference = choices.get(key) ?? {}
      if (choosing) {
        if (payload.key !== projectKey(cwd)) throw Error('Project changed')
        const { task, fingerprint } = payload
        const goal = goals.find(g => g === payload.goal)
        if (!goal || typeof task !== 'string' || !['', 'bugfix', 'feature', 'refactor', 'docs'].includes(task) ||
            typeof fingerprint !== 'string' || (task && process.env.BREEDER_TASK_TYPE)) throw Error('Invalid selection')
        preference = { goal, task: task || undefined, fingerprint: fingerprint || undefined }
      }
      if (payload.action === 'restore') preference = {}
      const project = projectSettings(root, cwd, rating || choosing ? { action: 'read' } : payload, recent.get(id), catalog, id, preference)
      if (choosing && preference.fingerprint && !project.options.some(p => p.fingerprint === preference.fingerprint))
        throw Error('Invalid instruction')
      if (choosing || payload.action === 'restore') {
        choices.delete(key)
        if (choosing) choices.set(key, preference)
        if (choices.size > 100) choices.delete(choices.keys().next().value!)
      }
      if (rating) {
        if (payload.key !== project.key) throw Error('Project changed')
        history.rate(key, payload.code, payload.previous, payload.rating)
      }
      const value = { ...project, comparisons: history.snapshot(key) }
      return { ok: true, value }
    } catch (error) {
      if (error instanceof Error && error.message === 'Stale settings') {
        return { ok: false, error: { code: 'BREEDER_STALE', message: 'Refresh settings', details: {} } }
      }
      return { ok: false, error: { code: 'BREEDER_SETTINGS', message: 'Check the project session and refresh.', details: {} } }
    }
  }))
}
