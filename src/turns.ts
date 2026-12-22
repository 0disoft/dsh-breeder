import { ToolTrace } from './tool-metrics'
import { chatModelKey, policyFor } from './library'
import { defaultFor, defaults, type Preference } from './default-policy'
import { assignment } from './live'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { active, deployment, type State, digest, projectKey, readState, workTypes } from './project-state'
import { defaultPreferences, enabled, settings, routingSettings, appendOutcome, type Outcome } from './management'
import { strategies, type Usage } from './index'

export function classify(text: string) {
  if (/不要|禁止|仅|不许|只需|मत|नहीं|केवल|\b(?:no|sin|ne|pas|sans|seulement|not)\b/iu.test(text)) return
  if (text.length > 4000 || /[?？`]|하지\s*마|하지\s*말|말고|금지|없이|않고|하지\s*않|only|don't|do not|never/i.test(text)) return
  if (/\b(?:review|analy[sz]e|diagnose)\b/i.test(text) && !/\b(?:and|then)\s+(?:fix|implement|add|refactor)\b/i.test(text)) return
  const request = text.trim().replace(/\s+/g, ' ')
  if (/분석|검토|설명|진단|explain/i.test(request) &&
      !/(?:분석|검토|설명|진단)(?:하(?:고|여)|한 뒤|해서| 후).{0,80}(?:수정|고쳐|해결|추가|구현|리팩터링|작성)(?:해|해줘|해 줘|해 주세요|해주세요)?[.!]*$/i.test(request)) return
  const matches = [
    ['bugfix', /修复|修正|(?:बग|त्रुटि).{0,25}ठीक|\b(?:corrige[rz]?|corrija|arregla[r]?|répare[rz]?) .{0,25}(?:bug|error|erreur)|(?:버그|오류|에러|결함).{0,30}(?:수정|고쳐|해결)|\bfix /i],
    ['feature', /(?:新增|添加|实现).{0,18}功能|(?:सुविधा|फ़ीचर).{0,20}(?:जोड़|लागू)|(?:añade|agrega|implementa|ajoute[rz]?|implémente[rz]?) .{0,25}(?:función|funcionalidad|fonctionnalité)|기능.{0,20}(?:추가|구현)|\b(?:implement|add) /i],
    ['refactor', /重构|रीफैक्टर|रिफैक्टर|refactoriz|refactoris|리팩터링|리팩토링|\brefactor /i],
    ['docs', /(?:更新|编写|修改).{0,15}(?:文档|readme)|(?:दस्तावेज़?|readme).{0,20}(?:लिख|अपडेट)|(?:actualiza|escribe|mets? à jour|mettez à jour|rédige[rz]?).{0,25}(?:documentación|documentation|readme)|(?:문서|readme).{0,20}(?:작성|수정|갱신|퇴고)|\b(?:write|update) (?:the )?(?:docs|readme)/i],
  ] as const
  const hits = matches.filter(([, pattern]) => pattern.test(request))
  if (hits.length !== 1) return
  const traits = [
    ['scope', /单个文件|एक फ़ाइल|un solo archivo|un seul fichier|최소 변경|변경 범위|한 파일|single file|minimal change/i],
    ['regression', /回归|प्रतिगमन|regresión|régression|회귀|기존 동작|regression|preserve behavior/i],
    ['validation', /输入验证|इनपुट सत्यापन|validación de entrada|validation des entrées|입력 검증|유효성|input validation|validate input/i],
    ['compat', /兼容|संगतता|호환|compatib/i],
  ] as const
  const matched = traits.filter(([,pattern]) => pattern.test(request))
  return hits[0][0] + (matched.length === 1 ? ':' + matched[0][0] : '')
}

export function selection(root: string, cwd: string, inferred?: string, model?: string) {
  const type = process.env.BREEDER_TASK_TYPE || inferred
  if (type && workTypes.includes(type)) {
    const [base,trait] = type.split(':')
    if (trait) {
      const specialized = readState(root,projectKey(cwd,type))
      if (policyFor(root,specialized,model)) return specialized
    }
    const scoped = readState(root, projectKey(cwd, base))
    if (scoped.stack.length || policyFor(root,scoped,model)) return scoped
  }
  return readState(root, projectKey(cwd))
}

type Event = { type: string; time?: number; data: {
  callId?: string; name?: string; arguments?: string; error?: unknown
  model?: string; turn?: number; reason?: unknown; usage?: Usage; message?: { toolCallId?: string; source?: { callId?: string; model?: string; provider?: string }; isError?: boolean }
  isError?: boolean; result?: { isError?: boolean }
} }
type Session = { id: string; header?: { cwd?: string } }
type Turn = { trace?: ToolTrace; consentId?: string; row: Outcome; key: string; turn?: number; messages: number }

export type Decision = ReturnType<typeof assignment> | {mode:'policy' | 'default'; id:string; model:string; strategy:ReturnType<typeof active>}

export function planInstruction(root: string, state: State, session: string | undefined, model?: string,
  task?: string, catalog = defaults, preference: Preference = {}) {
  const taskType = process.env.BREEDER_TASK_TYPE || task
  function result(reason: string, choice?: Decision, scope?: string) {
    const strategy = choice?.strategy ?? active(state)
    const source = choice?.mode ?? (state.stack.length ? 'project' : 'baseline')
    return { choice, strategy, source, reason, task: taskType, scope }
  }
  if (!model) return result('unknownModel')
  const pref = session !== undefined ? routingSettings(root, state.key, { model, deployment: deployment(state) }) : undefined
  // Assignment deterministically computes a bucket. Recording remains in observeTurns.
  const live = pref && session !== undefined ? assignment(pref, state, session, model, root) : undefined
  if (live) return result('experiment', live)
  const policy = policyFor(root, state, model)
  if (policy) return result('approved', { mode: 'policy', id: policy.evidence, model, strategy: policy.id })
  if (state.stack.length) return result('approved')
  if (state.revision) return result('rollback')
  if (process.env.BREEDER_GOAL) return result('goal')
  const prefs = pref ?? settings(root, state.key)
  if (!defaultPreferences(root, prefs).enabled) return result('off')
  if (!catalog.length) return result('empty')
  const item = defaultFor(model, taskType, catalog, preference, 'chat')
  if (!item) return result('unmatched')
  return result(item.fingerprint === preference.fingerprint ? 'manualChoice' : 'match', { mode: 'default', id: item.fingerprint, model, strategy: item.strategy }, item.task)
}

export function resolveDecision(...args: Parameters<typeof planInstruction>): Decision {
  return planInstruction(...args).choice
}

export function observeTurns(root: string, routes = new Map<string, string>(), pinned = new Map<string, State>(), applied = new Map<string, Decision>()) {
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
        const state = selection(root, cwd, routes.get(id), data.model)
        active(state)
        pinned.set(id, state)
        const pref = settings(root, state.key)
        if (!enabled(pref)) return
        const strategy = active(state)
        const taskType = process.env.BREEDER_TASK_TYPE || routes.get(id)
        const scoped = state.key !== projectKey(cwd)
        const selectionReason = scoped ? (process.env.BREEDER_TASK_TYPE ? '직접 지정' : '작업 유형 일치') :
          strategy === 'baseline' ? '추가 지시 없음' : '프로젝트 기본값'
        const row: Outcome = { taskType:taskType && workTypes.includes(taskType) ? taskType : undefined, selectionReason, id: randomUUID(), deployment: deployment(state), at: Date.now(), revision: state.revision, strategy,
          hash: digest(strategies[strategy]), source: 'session', model: '', status: 'unknown', tokens: 0, inputTokens: 0, outputTokens: 0, tools: 0, toolErrors: 0 }
        turns.set(id, { trace: pref.recordTools === true ? new ToolTrace() : undefined, consentId: pref.consentId, row, key: state.key, turn: data.turn, messages: 0 })
        return
      }
      if (type === 'turn/end') pinned.delete(id)
      const entry = turns.get(id)
      if (!entry || (data.turn !== undefined && entry.turn !== data.turn)) return
      const { row, key } = entry
      if (type === 'assistant/message' || type === 'assistant/attempt') {
        const source = data.message?.source
        const choice = applied.get(id)
        const provider = source?.provider ?? (choice?.model.includes('@') ? choice.model.split('@')[0] : undefined)
        const model = chatModelKey(source?.model, provider)
        if (model) {
          row.model = row.model && row.model !== model ? '(mixed)' : model
        } else if (applied.get(id)) row.model = '(unknown)'
        entry.messages++
        const usage = data.usage
        if (!usage || ![usage.inputTokens, usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) row.tokens = null
        else if (row.tokens != null) {
          row.inputTokens! += usage.inputTokens
          row.outputTokens! += usage.outputTokens
          row.tokens += usage.inputTokens + usage.outputTokens
        }
      } else if (type === 'tool/call') {
        entry.trace?.start(data.callId, data.name, data.arguments, event.time)
      } else if (type === 'tool/result') {
        const failed = !!data.error || data.isError === true || data.result?.isError === true || data.message?.isError === true
        const call = data.message?.source?.callId ?? data.message?.toolCallId ?? data.callId
        if (entry.trace && !entry.trace.finish(call, failed, event.time)) return
        row.tools!++
        if (failed) row.toolErrors!++
      } else if (type === 'turn/end') {
        turns.delete(id)
        const choice = applied.get(id)
        const current = selection(root, session.header?.cwd ?? '', routes.get(id), choice?.model ?? row.model)
        if (current.key !== key || current.revision !== row.revision || active(current) !== row.strategy) return
        const reason = data.reason && typeof data.reason === 'object' && 'kind' in data.reason ? data.reason.kind : null
        row.reason = reason === 'completed' || reason === 'aborted' || reason === 'error' || reason === 'max-tokens' || reason === 'blocked' ? reason : 'unknown'
        if (reason === 'aborted') row.status = 'cancelled'
        if (!entry.messages) row.tokens = null
        if (row.tokens == null) {
          delete row.inputTokens
          delete row.outputTokens
        }
        row.model ||= '(unknown)'
        row.toolMetrics = entry.trace?.snapshot()
        row.durationMs = Math.max(0, Date.now() - row.at)
        appendOutcome(root, key, value => {
          if (!enabled(value) || value.consentId !== entry.consentId) throw Error('Observation disabled')
          if (choice) {
            if (row.model !== choice.model) return
            if (choice.mode === 'default') {
              row.policy = choice.id
              row.selectionReason = '내장 기본 지침'
            } else if (choice.mode === 'policy') {
              const item = policyFor(root,current,choice.model)
              if (!item || item.evidence !== choice.id) return
              row.policy = choice.id
              row.selectionReason = '모델 정책 · ' + item.goal
            } else {
              const live = assignment(value,current,id,choice.model,root)
              if (live?.id !== choice.id || live.mode !== choice.mode) return
              row.group = choice.group
              row.selectionReason = choice.mode === 'compare' ? '실사용 비교' : '비교 결과 적용'
              if (choice.mode === 'compare') row.comparison = choice.id
              else row.routed = choice.id
            }
            row.strategy = choice.strategy
            row.hash = digest(strategies[choice.strategy])
          }
          value.outcomes.push(row)
        }, { model: row.model, deployment: deployment(current) })
      }
    } catch {
      // A missing project, concurrent write or malformed event must not interrupt the agent.
      turns.delete(id)
    }
  }
}
