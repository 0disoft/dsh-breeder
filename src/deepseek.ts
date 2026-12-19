import {flashRoute,verifyFlash} from './flash-model'
import { nativeEndpoint } from './experiment-plan'
import type { Spending } from './spending'
import { strategies } from './index'
import { TrialFailure, type TrialDriver } from './benchmark'
import type { Propose } from './evolve'

export function deepSeek(model: string, key: string | undefined, timeoutMs: number, send = fetch, spending?: Spending, endpoint = nativeEndpoint) {
  if (!key || !flashRoute(model) || endpoint !== nativeEndpoint) {
    throw new Error('Missing role API key or invalid model ID')
  }
  let resolved: string | undefined

  async function complete(system: string, content: string, role: 'worker' | 'optimizer' | 'judge' = 'worker') {
    await verifyFlash(model,key!,send,AbortSignal.timeout(Math.min(timeoutMs,10000)))
    const settle = spending?.reserve(Buffer.byteLength(system) + Buffer.byteLength(content) + 256, 256, role)
    const response = await send(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model, max_tokens: 256, thinking: endpoint === nativeEndpoint ? { type: 'disabled' } : undefined, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
      }),
    }).catch(error => {
      if (error instanceof TypeError) throw new TrialFailure('request')
      throw error
    })
    if (!response.ok) {
      const status = response.status
      if (status === 401 || status === 403) throw new TrialFailure('auth')
      if (status === 402) throw new TrialFailure('balance')
      if (status === 429) {
        const after = response.headers.get('retry-after')
        const delay = after === null ? 1000 : Number.isFinite(Number(after))
          ? Number(after) * 1000 : Date.parse(after) - Date.now()
        throw new TrialFailure('rate-limit', Number.isFinite(delay) ? Math.max(0, delay) : 1000)
      }
      if (status >= 500 || status === 408) throw new TrialFailure('request')
      throw new TrialFailure('request')
    }
    const body = await response.json()
    if (typeof body.model !== 'string' || !flashRoute(body.model) || (resolved && resolved !== body.model)) {
      throw new TrialFailure('model')
    }
    resolved = body.model
    const inputTokens = body.usage?.prompt_tokens
    const outputTokens = body.usage?.completion_tokens
    const usage = [inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)
      ? { inputTokens, outputTokens } : null
    settle?.(usage)
    let value: unknown = null
    try {
      value = JSON.parse(body.choices[0].message.content)
    } catch {
      // Malformed candidate answers fail grading; never persist model text.
    }
    return { value, usage, host: (endpoint === nativeEndpoint ? 'deepseek-api:' : 'compatible:') + resolved }
  }
  const propose: Propose = async feedback => {
    const result = await complete(
      'Use previousAttempts to favor recoveries without regressions. ' + (feedback.rules ? 'Choose an allowed choice id and optionally compose 1-4 rules with distinct conditions using keys from rules.conditions and rules.actions. Return only JSON {"id":"choice id","steps":[{"phase":"after-edit","when":"condition key","action":"action key"}]}.' :
      'Choose one allowed strategy based on aggregate failed checks. Return only JSON {"id":"choice id"}.'),
      JSON.stringify(feedback), 'optimizer',
    )
    const value = result.value
    if (feedback.rules && value && typeof value === 'object' && Object.keys(value).sort().join() === 'id,steps' && 'steps' in value && 'id' in value) {
      return { id: value.id, steps: value.steps, usage: result.usage }
    }
    if (feedback.rules && value && typeof value === 'object' && Object.keys(value).sort().join() === 'action,id,when' &&
        'id' in value && 'when' in value && 'action' in value && typeof value.when === 'string' && typeof value.action === 'string' &&
        Object.hasOwn(feedback.rules.conditions, value.when) && Object.hasOwn(feedback.rules.actions, value.action)) {
      return { id: value.id, when: value.when, action: value.action, usage: result.usage }
    }
    const id = value && typeof value === 'object' && Object.keys(value).length === 1 && 'id' in value ? value.id : null
    return { id, usage: result.usage }
  }
  const execute: TrialDriver = async ({ task, strategy, instruction = 'Return only JSON. ' }) => {
    const prompt = instruction + strategies[strategy]
    try {
      const { value, usage, host } = await complete(prompt, task)
      return { patch: value, format: 'public' as const, host, usage, toolCalls: 0 }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return 'timeout'
      throw error
    }
  }
  async function judge(summary: object) {
    const { value } = await complete('Review validation evidence for regressions and weak sample sizes. Return JSON {"verdict":"supported"|"uncertain"|"regression"}.', JSON.stringify(summary), 'judge')
    const verdict = value && typeof value === 'object' && 'verdict' in value ? value.verdict : null
    return verdict === 'supported' || verdict === 'uncertain' || verdict === 'regression' ? verdict : 'unavailable'
  }
  async function draft(prompt: string, grader: string, note: string) {
    const { value } = await complete(
      'Suggest one new test as JSON with only input and expected. Follow the specified grader: throws expects true, approximate [target,tolerance], range [min,max], jsonSchema required scalar type names, preserves the original output, contains/notContains a substring. Use a numeric input unless the task specifies strings or JSON.',
      JSON.stringify({ prompt, grader, note }),
    )
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 || !('input' in value) || !('expected' in value)) {
      throw Error('AI가 유효한 검증 사례를 반환하지 않았습니다.')
    }
    return { input: value.input, expected: value.expected }
  }
  return { propose, execute, judge, draft }
}
