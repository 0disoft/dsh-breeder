import { expect, test } from 'bun:test'
import type { HarnessLlm } from '../src/account-host'
import { registerWorkflow, type Commands } from '../src/workflow-command'

const model = 'deepseek-v4.1-flash-1214'
function fixture(review: string, available = model) {
  const calls: string[] = []
  const replies = ['draft', review, 'corrected']
  const llm: HarnessLlm = {
    async listModels() { return [{ id: available }] },
    async prepareCall(config) {
      calls.push(config.model)
      return { config, async *stream() {
        yield { type: 'text-delta', text: replies.shift() }
        yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    },
  }
  let handler!: Parameters<Commands['register']>[0]['handler']
  const dispose = registerWorkflow({ register(command) { handler = command.handler } }, () => llm)
  const send = (rawInput: string, id = 'one', cwd = process.cwd()) =>
    handler({ rawInput, agent: { session: { id, header: { cwd } } } })
  async function preview() {
    const result = await send('review shorten this')
    expect(result.kind).toBe('success')
    const command = result.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!command) throw Error('Missing confirmation')
    return command
  }
  return { calls, send, preview, dispose }
}

test('review approval is session and workspace specific, single-use and skips unnecessary repair', async () => {
  const f = fixture('{"pass":true}')
  try {
    const command = await f.preview()
    expect((await f.send(command, 'other')).kind).toBe('error')
    expect((await f.send(command, 'one', process.cwd() + '/other')).kind).toBe('error')
    expect(f.calls).toHaveLength(0)
    const result = await f.send(command)
    expect(result.kind).toBe('success')
    expect(result.text).toContain('draft')
    expect(result.text).toContain('20 토큰')
    expect((await f.send(command)).kind).toBe('error')
    expect(f.calls).toEqual([model, model])
  } finally { f.dispose() }
})

test('a specific review failure triggers exactly one revision', async () => {
  const f = fixture('{"pass":false,"issue":"too long"}')
  try {
    const result = await f.send(await f.preview())
    expect(result.kind).toBe('success')
    expect(result.text).toContain('corrected')
    expect(result.text).toContain('30 토큰')
    expect(f.calls).toEqual([model, model, model])
  } finally { f.dispose() }
})

test('invalid verdict preserves the draft without another call', async () => {
  const f = fixture('{"pass":false}')
  try {
    const result = await f.send(await f.preview())
    expect(result.kind).toBe('error')
    expect(result.text).toContain('미확정 초안')
    expect(f.calls).toHaveLength(2)
  } finally { f.dispose() }
})

test('cancel, overlapping commands and unversioned aliases never authorize extra calls', async () => {
  const f = fixture('{"pass":true}')
  const alias = fixture('', 'deepseek-flash')
  try {
    expect((await alias.send('review test')).kind).toBe('error')
    expect(alias.calls).toHaveLength(0)
    const old = await f.preview()
    await f.send('review cancel')
    expect((await f.send(old)).kind).toBe('error')
    const command = await f.preview()
    const pending = f.send(command)
    expect((await f.send(command)).kind).toBe('error')
    await f.send('review cancel')
    expect((await pending).kind).toBe('error')
    expect(f.calls.length).toBeLessThanOrEqual(1)
  } finally { f.dispose(); alias.dispose() }
})
