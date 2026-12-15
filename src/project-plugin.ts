import { isAbsolute } from 'node:path'
import { apply as applyTrial, strategies } from './index'
export { strategies, parentIds } from './index'
import { assignment } from './live'
import { settings, routingSettings } from './management'
import { classify, observeTurns, selection } from './turns'
import { active, storage, projectKey, type State } from './project-state'

export const name = 'dsh-breeder-project'
export const inject = ['systemPrompt']

type Context = {
  systemPrompt: {
    section(section: {
      name: string
      order: number
      interpolate: boolean
      text(input: { modelSelection?: { model?: string }; session: { id: string; header: { cwd?: string } } }): string
    }): void
  }
}

export function apply(ctx: Context & Parameters<typeof applyTrial>[0], trial?: Parameters<typeof applyTrial>[1]) {
  if (trial?.sessionId) return applyTrial(ctx, trial)
  const root = storage(false)
  const routes = new Map<string, string>()
  const starts = new Map<string, Parameters<typeof observe>[1]>()
  const queues = new Map<string, (string | undefined)[]>()
  const pinned = new Map<string, State>()
  const applied = new Map<string, ReturnType<typeof assignment>>()
  const observe = observeTurns(root, routes, pinned, applied)
  ctx.on('session/event', (session, event) => {
    const { id } = session
    if (event.type === 'turn/start') starts.set(id, event)
    if (event.type === 'agent/inbox/spliced') {
      const data = event.data as { target?: string; start?: number; removedCount?: number; outcome?: string;
        inserted?: { source?: { kind?: string }; content?: { text?: string }[] }[] }
      const cwd = (session as { header?: { cwd?: string } }).header?.cwd
      if (data.target !== 'next-turn' || !cwd || !isAbsolute(cwd) || process.env.BREEDER_TASK_TYPE) return
      try {
        const key = projectKey(cwd)
        if (!settings(root, key).routing) { queues.delete(id); return }
        const queue = queues.get(id) ?? []
        const added = (data.inserted ?? []).map(message => message.source?.kind === 'user' ?
          classify(message.content?.map(block => block.text ?? '').join(' ') ?? '') : undefined)
        const removed = queue.splice(data.start ?? 0, data.removedCount ?? 0, ...added)
        if (queue.length) queues.set(id, queue)
        else queues.delete(id)
        if (data.outcome !== 'canceled' && removed.length === 1 && removed[0]) {
          routes.set(id, removed[0])
          const start = starts.get(id)
          if (start) observe(session, start)
        }
      } catch { queues.delete(id); routes.delete(id) }
      return
    }
    observe(session, event)
    if (event.type === 'turn/end') { routes.delete(id); starts.delete(id); applied.delete(id) }
  })
  ctx.systemPrompt.section({
    name, order: 100, interpolate: false,
    text({ session, modelSelection }) {
      const cwd = session?.header?.cwd
      if (!cwd || !isAbsolute(cwd)) return ''
      try {
        const state = pinned.get(session.id) ?? selection(root, cwd, routes.get(session.id))
        if (pinned.has(session.id) && !applied.has(session.id)) {
          const pref = routingSettings(root,state.key)
          applied.set(session.id, assignment(pref,state,session.id,modelSelection?.model))
        }
        return strategies[applied.get(session.id)?.strategy ?? active(state)]
      } catch {
        // A missing directory or stale approval must never inject an unverified instruction.
        return ''
      }
    },
  })
}
