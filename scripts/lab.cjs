const { workspace } = require('./workspace.cjs')

async function respond(job, options, turn) {
  if (turn > 8) throw Error('Turn limit')
  if (!job.model) return { text: JSON.stringify(job.actions[turn - 1] ?? { op: 'done' }), usage: null }
  if (job.approved !== true || !job.key) throw Error('Paid run not approved')
  const messages = options.messages.map(m => ({ role: m.role, content: m.content.map(b => b.text).join(' ') }))
  if (job.inputLimit && Buffer.byteLength(JSON.stringify(messages)) + 256 > job.inputLimit) throw Error('Harness input budget exceeded')
  const response = await fetch(job.relay || 'https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([options.signal, AbortSignal.timeout(30000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + job.key },
    body: JSON.stringify(job.relay ? {turn,messages} : { model: job.model, messages, max_tokens: 1024, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } }),
  })
  if (!response.ok) throw Error('Provider failure: ' + response.status)
  const data = await response.json()
  if (!data.model || (job.resolved && job.resolved !== data.model)) throw Error('Model changed')
  job.resolved = data.model
  const usage = data.usage && { inputTokens: data.usage.prompt_tokens, outputTokens: data.usage.completion_tokens }
  if (usage && [usage.inputTokens,usage.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
    const total = job.measured ??= { inputTokens:0, outputTokens:0, count:0 }
    total.inputTokens += usage.inputTokens
    total.outputTokens += usage.outputTokens
    total.count++
  }
  return { text: data.choices[0].message.content, usage }
}

async function run(agent, job, reports, createUserMessage) {
  const ws = workspace(job.files, job.example)
  let status = 'limit'
  for (let turn = 1; turn <= 8; turn++) {
    if (reports.length !== turn || reports.at(-1).reason.kind !== 'completed' || job.messages.length !== turn) throw Error('Incomplete agent turn')
    let feedback
    try {
      const action = JSON.parse(job.messages.at(-1)[0].text)
      if (action.op === 'done') {
        status = 'done'
        break
      }
      feedback = await ws.act(action)
    } catch {
      status = 'invalid'
      break
    }
    if (turn < 8) {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: JSON.stringify({ result: feedback }) }], source: { kind: 'user' } }))
      await agent.whenIdle()
    }
  }
  const usage = reports.every(r => r.usage) ? reports.reduce((sum, r) => sum + r.usage.inputTokens + r.usage.outputTokens, 0) : null
  return { status, files: ws.files, events: ws.events, requests: reports.length, usage, measured:job.measured, model: job.resolved ?? 'fixture' }
}
module.exports = { respond, run }
