import { managerHost } from './manager-host'
import { comparisonHistory } from './review-history'
import { registerWorkflow, type Commands } from './workflow-command'
import { isAbsolute } from 'node:path'
import { apply as applyTrial, strategies } from './index'
export { strategies, parentIds } from './index'
import { chatModelKey } from './library'
import { registerSettings, type SettingsScope, type PromptStatus } from './harness-settings'
import { reviewKey } from './review-history'
import { defaults, type Preference } from './default-policy'
import { settings } from './management'
import { classify, planInstruction, observeTurns, selection, type Decision } from './turns'
import { storage, projectKey, type State } from './project-state'

export const name = 'dsh-breeder-project'
export const inject = ['systemPrompt']

type Context = {
  get?(name:'llm'):import('./account-host').HarnessLlm|undefined
  inject?(names:['connection', 'sessions', 'webServer'],callback:(scope: SettingsScope)=>void):void
  inject?(names:string[],callback:(context:{commands:Commands;effect(callback:()=>()=>void):void})=>void):void
  systemPrompt: {
    section(section: {
      name: string
      order: number
      interpolate: boolean
      text(input: { modelSelection?: { model?: string; provider?: string }; session: { id: string; header: { cwd?: string } } }): string
    }): void
  }
}

export function apply(ctx: Context & Parameters<typeof applyTrial>[0], trial?: Parameters<typeof applyTrial>[1]) {
  if (trial?.sessionId) return applyTrial(ctx, trial)
  const history = comparisonHistory()
  const manager = managerHost(() => ctx.get?.('llm'))
  ctx.inject?.(['commands'], scope => {
    scope.effect(()=>registerWorkflow(scope.commands,()=>ctx.get?.('llm'), history, manager))
  })
  registerProject(ctx, storage(false), defaults, history, manager)
}

export function registerProject(ctx: Context & Pick<Parameters<typeof applyTrial>[0], 'on'>, root: string, catalog: typeof defaults, history = comparisonHistory(), manager = managerHost()) {
  const choices = new Map<string, Preference>()
  const recent = new Map<string, PromptStatus>()
  ctx.inject?.(['connection', 'sessions', 'webServer'], scope => registerSettings(scope, root, recent, history, manager, catalog, choices))
  const routes = new Map<string, string>()
  const inferredDefaults = new Map<string, string>()
  const specialized = catalog.some(item => item.task !== 'general')
  const starts = new Map<string, Parameters<typeof observe>[1]>()
  const queues = new Map<string, (string | undefined)[]>()
  const pinned = new Map<string, State>()
  const applied = new Map<string, Decision>()
  const observe = observeTurns(root, routes, pinned, applied)
  ctx.on('session/event', (session, event) => {
    const { id } = session
    if (event.type === 'turn/start') {
      starts.set(id, event)
      const cwd = session.header?.cwd
      const task = cwd && choices.get(reviewKey(id, cwd))?.task
      if (task) routes.set(id, task)
    }
    if (event.type === 'agent/inbox/spliced') {
      const data = event.data as { target?: string; start?: number; removedCount?: number; outcome?: string;
        inserted?: { source?: { kind?: string }; content?: { text?: string }[] }[] }
      const cwd = session.header?.cwd
      if (data.target !== 'next-turn' || !cwd || !isAbsolute(cwd) || process.env.BREEDER_TASK_TYPE) return
      try {
        if (choices.get(reviewKey(id, cwd))?.task) return
        const key = projectKey(cwd)
        const routing = settings(root, key).routing
        if (!routing && (!specialized || routing === false)) { queues.delete(id); inferredDefaults.delete(id); return }
        const queue = queues.get(id) ?? []
        const added = (data.inserted ?? []).map(message => message.source?.kind === 'user' ?
          classify(message.content?.map(block => block.text ?? '').join(' ') ?? '') : undefined)
        const removed = queue.splice(data.start ?? 0, data.removedCount ?? 0, ...added)
        if (queue.length) queues.set(id, queue)
        else queues.delete(id)
        if (data.removedCount) inferredDefaults.delete(id)
        if (data.outcome !== 'canceled' && removed.length === 1 && removed[0]) {
          if (!routing) {
            inferredDefaults.set(id, removed[0])
            return
          }
          routes.set(id, removed[0])
          const start = starts.get(id)
          if (start) observe(session, start)
        }
      } catch { queues.delete(id); routes.delete(id); inferredDefaults.delete(id) }
      return
    }
    if (event.type === 'turn/end' && event.data.turn !== undefined) {
      const activeTurn = starts.get(id)?.data.turn
      if (activeTurn !== undefined && activeTurn !== event.data.turn) return
    }
    observe(session, event)
    if (event.type === 'turn/end') { routes.delete(id); inferredDefaults.delete(id); starts.delete(id); applied.delete(id) }
  })
  ctx.systemPrompt.section({
    name, order: 100, interpolate: false,
    text({ session, modelSelection }) {
      const cwd = session?.header?.cwd
      if (!cwd || !isAbsolute(cwd)) return ''
      try {
        const preference = choices.get(reviewKey(session.id, cwd))
        const task = routes.get(session.id) ?? preference?.task
        const model = chatModelKey(modelSelection?.model, modelSelection?.provider)
        const start = starts.get(session.id)
        if (model && start && !applied.has(session.id)) {
          const resolved = selection(root,cwd,task,model)
          if (resolved.key !== pinned.get(session.id)?.key) observe(session,{...start,data:{...start.data,model}})
        }
        const state = pinned.get(session.id) ?? selection(root, cwd, task,model)
        const prior = applied.get(session.id)
        if (prior && prior.model !== model) return ''
        if (prior) return strategies[prior.strategy]
        const { choice, strategy, source, task: selectedTask } = planInstruction(root, state, pinned.has(session.id) ? session.id : undefined,
          model, task ?? inferredDefaults.get(session.id), catalog, preference)
        if (pinned.has(session.id)) applied.set(session.id, choice)
        recent.delete(session.id)
        recent.set(session.id, { cwd, model, source, strategy, task: selectedTask })
        if (recent.size > 100) recent.delete(recent.keys().next().value!)
        return strategies[strategy]
      } catch {
        // A missing directory or stale approval must never inject an unverified instruction.
        return ''
      }
    },
  })
}
