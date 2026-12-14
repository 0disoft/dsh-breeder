export const name = 'dsh-breeder'

const parents = {
  reproduce: 'Reproduce the failure before editing.',
  boundary: 'Check boundary values after editing.',
} as const

export const parentIds = ['reproduce', 'boundary'] as const
const contract = 'Check input types, rounding and the specified rejection rules.'
export const strategies = {
  baseline: '',
  ...parents,
  contract,
  reproduceContract: parents.reproduce + ' ' + contract,
  boundaryContract: parents.boundary + ' ' + contract,
  full: parents.reproduce + ' ' + parents.boundary + ' ' + contract,
  combined: parentIds.map(id => parents[id]).join(' '),
} as const

export type Usage = { inputTokens: number; outputTokens: number }

type SessionEvent = { type: string; data: { usage?: Usage; reason?: unknown } }
type Scope = {
  systemPrompt: { section(section: { name: string; text: string; order: number }): void }
  on(event: 'session/event', listener: (session: { id: string }, event: SessionEvent) => void): void
}
type Trial = {
  sessionId: string
  strategy: keyof typeof strategies
  onEnd(result: { reason: unknown; usage: Usage | null }): void
}

// Mount only in the agent's setup scope, never on the shared desktop context.
export function apply(ctx: Scope, trial: Trial) {
  if (!trial?.sessionId || !Object.hasOwn(strategies, trial.strategy) || typeof trial.onEnd !== 'function') {
    throw new Error('Breeder requires a session, a known strategy and a result handler')
  }
  const text = strategies[trial.strategy]
  if (text) ctx.systemPrompt.section({ name, text, order: 100 })
  let usage: Usage | null = null
  let incomplete = false
  ctx.on('session/event', (session, event) => {
    if (session.id !== trial.sessionId) return
    if (event.type === 'assistant/message') {
      const next = event.data.usage
      if (!next || ![next.inputTokens, next.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
        incomplete = true
        return
      }
      usage ??= { inputTokens: 0, outputTokens: 0 }
      usage.inputTokens += next.inputTokens
      usage.outputTokens += next.outputTokens
    } else if (event.type === 'turn/end') {
      trial.onEnd({ reason: event.data.reason, usage: incomplete ? null : usage })
      usage = null
      incomplete = false
    }
  })
}
