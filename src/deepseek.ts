import { strategies } from './index'
import type { TrialDriver } from './benchmark'
import type { Propose } from './evolve'

export function deepSeek(model: string, key: string | undefined, timeoutMs: number, send = fetch) {
  if (!key || !/^[a-zA-Z0-9._-]{1,80}$/.test(model) || model === 'offline-replay') {
    throw new Error('Set DEEPSEEK_API_KEY and a valid model ID')
  }
  let resolved: string | undefined
  let blocked = false
  async function complete(system: string, content: string) {
    if (blocked) throw new Error('Provider unavailable')
    const response = await send('https://api.deepseek.com/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model, max_tokens: 256, thinking: { type: 'disabled' }, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
      }),
    })
    if (!response.ok) {
      if ([400, 401, 402, 403, 404, 422, 429].includes(response.status)) blocked = true
      throw new Error('Provider failed')
    }
    const body = await response.json()
    if (typeof body.model !== 'string' || !body.model || (resolved && resolved !== body.model)) {
      blocked = true
      throw new Error('Missing or changed model')
    }
    resolved = body.model
    const inputTokens = body.usage?.prompt_tokens
    const outputTokens = body.usage?.completion_tokens
    const usage = [inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)
      ? { inputTokens, outputTokens } : null
    let value: unknown = null
    try {
      value = JSON.parse(body.choices[0].message.content)
    } catch {
      // Malformed candidate answers fail grading; never persist model text.
    }
    return { value, usage, host: 'deepseek-api:' + resolved }
  }
  const propose: Propose = async feedback => {
    const result = await complete(
      'Choose one allowed strategy based on aggregate failed checks. Return only JSON {"id":"choice id"}.',
      JSON.stringify(feedback),
    )
    const value = result.value
    const id = value && typeof value === 'object' && Object.keys(value).length === 1 && 'id' in value ? value.id : null
    return { id, usage: result.usage }
  }
  const execute: TrialDriver = async ({ task, strategy }) => {
    const prompt = 'Select the correct implementation. Return only JSON {"solution.ts":"variant id"}. ' + strategies[strategy]
    try {
      const { value, usage, host } = await complete(prompt, task)
      return { patch: value, host, usage, toolCalls: 0 }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return 'timeout'
      throw error
    }
  }
  return { propose, execute }
}
