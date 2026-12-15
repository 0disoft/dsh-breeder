import { assignment } from './live'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { active, deployment, type State, digest, projectKey, readState, workTypes } from './project-state'
import { enabled, preferences, updatePreferences, type Outcome } from './management'
import { strategies, type Usage } from './index'

export function classify(text: string) {
  if (text.length > 500 || /[?？\n`]|하지\s*마|하지\s*말|금지|분석|검토|설명|진단|only|don't|do not|review|explain|analy[sz]e/i.test(text)) return
  const matches = [
    ['bugfix', /(?:버그|오류|에러|결함).{0,30}(?:수정|고쳐|해결)|^(?:please )?fix /i],
    ['feature', /기능.{0,20}(?:추가|구현)|^(?:please )?(?:implement|add) /i],
    ['refactor', /리팩터링|리팩토링|^refactor /i],
    ['docs', /(?:문서|readme).{0,20}(?:작성|수정|갱신|퇴고)|^(?:write|update) (?:the )?(?:docs|readme)/i],
  ] as const
  const hits = matches.filter(([, pattern]) => pattern.test(text.trim()))
  return hits.length === 1 ? hits[0][0] : undefined
}

export function selection(root: string, cwd: string, inferred?: string) {
  const type = process.env.BREEDER_TASK_TYPE || inferred
  if (type && workTypes.includes(type)) {
    const scoped = readState(root, projectKey(cwd, type))
    if (scoped.stack.length) return scoped
  }
  return readState(root, projectKey(cwd))
}

type Event = { type: string; data: {
  turn?: number; reason?: unknown; usage?: Usage; message?: { source?: { model?: string }; isError?: boolean }
  isError?: boolean; result?: { isError?: boolean }
} }
type Session = { id: string; header?: { cwd?: string } }
type Turn = { consentId?: string; row: Outcome; key: string; turn?: number; messages: number }

export function observeTurns(root: string, routes = new Map<string, string>(), pinned = new Map<string, State>(), applied = new Map<string, ReturnType<typeof assignment>>()) {
  const turns = new Map<string, Turn>()
  return (session: Session, event: Event) => {
    const { id } = session
    const { type, data } = event
    try {
      if (type === 'turn/start') {
        turns.delete(id)
        pinned.delete(id)
        applied.delete(id)
        const cwd = session.header?.cwd
        if (!cwd || !isAbsolute(cwd)) return
        const state = selection(root, cwd, routes.get(id))
        active(state)
        pinned.set(id, state)
        const pref = preferences(root, state.key)
        if (!enabled(pref)) return
        const strategy = active(state)
        const row: Outcome = { id: randomUUID(), deployment: deployment(state), at: Date.now(), revision: state.revision, strategy,
          hash: digest(strategies[strategy]), source: 'session', model: '', status: 'unknown', tokens: 0, tools: 0, toolErrors: 0 }
        turns.set(id, { consentId: pref.consentId, row, key: state.key, turn: data.turn, messages: 0 })
        return
      }
      if (type === 'turn/end') pinned.delete(id)
      const entry = turns.get(id)
      if (!entry || (data.turn !== undefined && entry.turn !== data.turn)) return
      const { row, key } = entry
      if (type === 'assistant/message' || type === 'assistant/attempt') {
        const model = data.message?.source?.model
        if (typeof model === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/.test(model)) {
          row.model = row.model && row.model !== model ? '(mixed)' : model
        } else if (applied.get(id)) row.model = '(unknown)'
        entry.messages++
        const usage = data.usage
        if (!usage || ![usage.inputTokens, usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) row.tokens = null
        else if (row.tokens != null) row.tokens += usage.inputTokens + usage.outputTokens
      } else if (type === 'tool/result') {
        row.tools!++
        if (data.isError === true || data.result?.isError === true || data.message?.isError === true) row.toolErrors!++
      } else if (type === 'turn/end') {
        turns.delete(id)
        const choice = applied.get(id)
        const current = selection(root, session.header?.cwd ?? '', routes.get(id))
        if (current.key !== key || current.revision !== row.revision || active(current) !== row.strategy) return
        const reason = data.reason && typeof data.reason === 'object' && 'kind' in data.reason ? data.reason.kind : null
        row.reason = reason === 'completed' || reason === 'aborted' || reason === 'error' || reason === 'max-tokens' || reason === 'blocked' ? reason : 'unknown'
        if (reason === 'aborted') row.status = 'cancelled'
        if (!entry.messages) row.tokens = null
        row.model ||= '(unknown)'
        row.durationMs = Math.max(0, Date.now() - row.at)
        updatePreferences(root, key, value => {
          if (!enabled(value) || value.consentId !== entry.consentId) throw Error('Observation disabled')
          if (choice) {
            const live = assignment(value,current,id,choice.model)
            if (live?.id !== choice.id || live.mode !== choice.mode || row.model !== choice.model) return
            row.group = choice.group
            row.strategy = choice.strategy
            row.hash = digest(strategies[choice.strategy])
            if (choice.mode === 'compare') row.comparison = choice.id
            else row.routed = choice.id
          }
          value.outcomes.push(row)
        })
      }
    } catch {
      // A missing project, concurrent write or malformed event must not interrupt the agent.
      turns.delete(id)
    }
  }
}
