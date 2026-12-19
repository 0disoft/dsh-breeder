import { expect, test } from 'bun:test'
import { comparisonHistory } from '../src/review-history'
import { managerHost } from '../src/manager-host'
import { reviewCommands, reviewRoute } from '../src/chat-review'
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
  const manager = managerHost()
  manager.languages.set('one', 'ko')
  const dispose = registerWorkflow({ register(command) { handler = command.handler } }, () => llm, undefined, manager)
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

test('cancelling stalled discovery releases the session and ignores late model replies', async () => {
  const first = Promise.withResolvers<{id:string}[]>()
  let attempts = 0
  const commands = reviewCommands(() => ({
    listModels: async () => ++attempts === 1 ? first.promise : [{id:model}],
    async prepareCall(config) {
      return { config, async *stream() {
        yield { type:'text-delta', text:'second answer' }
        yield { type:'usage', usage:{ inputTokens:2, outputTokens:3 } }
        yield { type:'finish', reason:{ kind:'stop' } }
      } }
    },
  }))
  const send = (action:string) => commands.handle(action, process.cwd(), 'one')
  try {
    const pending = send('review first')
    expect(attempts).toBe(1)
    await send('review cancel')
    expect(await pending).toMatchObject({ kind:'error', text:expect.stringContaining('취소') })
    const next = await send('review --single second')
    expect(next.kind).toBe('success')
    const confirm = next.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!confirm) throw Error('Missing approval after cancellation')
    first.resolve([{id:model}])
    await new Promise<void>(resolve => setImmediate(resolve))
    expect((await send('review --stats')).text).toContain('완료된 비교가 없어요')
    expect(await send(confirm)).toMatchObject({kind:'success',text:expect.stringContaining('second answer')})
    expect(attempts).toBe(2)
  } finally { commands.dispose() }
})

test('doctor works without a workspace and does not call the model', async () => {
  const f = fixture('')
  try {
    const result = await f.send('doctor', 'other', '')
    expect(result.kind).toBe('success')
    expect(result.text).toContain('No project session')
    expect(result.text).toContain('Client not yet confirmed')
    expect(f.calls).toEqual([])
  } finally { f.dispose() }
})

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

test('auto uses one call only for short transformations and previews the decision', async () => {
  const f = fixture('{"pass":false,"issue":"unused"}')
  try {
    expect((await f.send('review --auto')).kind).toBe('error')
    const preview = await f.send('review --auto 다음 문장을 다듬어 줘. 저장 후 다시 열어 주세요.')
    expect(preview.text).toContain('답변 1회')
    expect(preview.text).toContain('짧은 문장 변환')
    expect(f.calls).toHaveLength(0)
    const confirm = preview.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!confirm) throw Error('Missing confirmation')
    const result = await f.send(confirm)
    expect(result.kind).toBe('success')
    expect(result.text).toContain('추가 검토 생략 · 1회 · 10 토큰')
    expect(f.calls).toEqual([model])
  } finally { f.dispose() }
})

test('auto keeps review and repair for constrained transformations', async () => {
  const f = fixture('{"pass":false,"issue":"wrong format"}')
  try {
    const preview = await f.send('review --auto 요약하되 숫자는 반드시 유지해 줘')
    expect(preview.text).toContain('최대 3회')
    const confirm = preview.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!confirm) throw Error('Missing confirmation')
    expect((await f.send(confirm)).text).toContain('corrected')
    expect(f.calls).toEqual([model, model, model])
  } finally { f.dispose() }
})

test('auto keeps ambiguous, structured and long requests on the reviewed route', () => {
  const boundary = 'shorten '.padEnd(300, 'a')
  expect(reviewRoute(boundary).review).toBe(false)
  for (const task of [boundary + 'a', 'Explain this', 'translate 10', 'rewrite a\nb', 'summarize without changes', '요약 {}']) {
    expect(reviewRoute(task).review).toBe(true)
  }
})

async function compareReview(task: string, verdict: string) {
  const f = fixture(verdict)
  try {
    const preview = await f.send('review --compare ' + task)
    expect(preview.text).toContain('최대 3회')
    expect(f.calls).toHaveLength(0)
    const confirm = preview.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!confirm) throw Error('Missing confirmation')
    const result = await f.send(confirm)
    return { ...result, calls: f.calls }
  } finally { f.dispose() }
}

test('comparison shares one draft, separates actual usage and hypothetical savings', async () => {
  const result = await compareReview('shorten this', '{"pass":false,"issue":"too long"}')
  expect(result.kind).toBe('success')
  expect(result.calls).toEqual([model, model, model])
  expect(result.text).toContain('실제 사용 3회 · 30 토큰')
  expect(result.text).toContain('조건부 검토 · 1회 · 10 토큰')
  expect(result.text).toContain('20 토큰 (66.7%)')
  expect(result.text).toContain('조건부 검토 답변\ndraft')
  expect(result.text).toContain('항상 검토 답변\ncorrected')
})

test('same review path reuses the revision with zero savings', async () => {
  const result = await compareReview('analyze code', '{"pass":false,"issue":"missing"}')
  expect(result.calls).toHaveLength(3)
  expect(result.text).toContain('조건부 검토 · 3회 · 30 토큰')
  expect(result.text).toContain('절감 · 0 토큰 (0.0%)')
  expect(result.text.match(/corrected/g)).toHaveLength(1)
})

test('unchanged answer can still save review usage, invalid reviews report no savings', async () => {
  const result = await compareReview('translate hello', '{"pass":true}')
  expect(result.calls).toHaveLength(2)
  expect(result.text).toContain('두 방식의 답변 동일')
  expect(result.text).toContain('10 토큰 (50.0%)')
  const invalid = await compareReview('translate hello', '{}')
  expect(invalid.kind).toBe('error')
  expect(invalid.text).not.toContain('절감')
})

test('comparison rejects conflicting flags and empty requests', async () => {
  const f = fixture('{}')
  try {
    for (const input of ['--compare', '--auto --compare test', '--compare --auto test']) {
      expect((await f.send('review ' + input)).kind).toBe('error')
    }
    expect(f.calls).toHaveLength(0)
  } finally { f.dispose() }
})

test('rating is local, scoped, replaceable and does not retain answer text', async () => {
  const f = fixture('{"pass":false,"issue":"too long"}')
  try {
    const preview = await f.send('review --compare shorten private request')
    const confirm = preview.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!confirm) throw Error('Missing confirmation')
    const result = await f.send(confirm)
    const rate = result.text.match(/review --rate [a-f0-9]{8}/)?.[0]
    if (!rate) throw Error('Missing rating command')
    const stats = await f.send('review --stats')
    expect(stats.text).toContain('미평가')
    expect(stats.text).not.toMatch(/private|draft|corrected/)
    expect((await f.send(rate + ' both', 'other')).kind).toBe('error')
    expect((await f.send(rate + ' both', 'one', process.cwd() + '/other')).kind).toBe('error')
    expect((await f.send(rate + ' full')).text).toContain('조건부 검토 · 사용자 평가 성공률 0/1')
    const updated = await f.send(rate + ' auto')
    expect(updated.text).toContain('항상 검토 · 사용자 평가 성공률 0/1')
    expect(updated.text).toContain('조건부 검토 · 사용자 평가 성공률 1/1')
    await f.send('review --clear')
    expect((await f.send(rate + ' both')).kind).toBe('error')
    expect((await f.send('review --stats')).text).toContain('비교가 없어요')
    expect(f.calls).toHaveLength(3)
  } finally { f.dispose() }
})

test('aggregate savings use total usage, ratings exclude pending and respect identical answers', () => {
  const history = comparisonHistory()
  const full = { calls: 3, tokens: 90, ms: 120 }
  const auto = { calls: 1, tokens: 30, ms: 40 }
  const code = history.add('s', { full, auto, identical: true })
  history.add('s', { full: auto, auto, identical: true })
  expect(history.command('s', '--rate ' + code + ' full')?.kind).toBe('error')
  const result = history.command('s', '--rate ' + code + ' both')
  expect(result?.text).toContain('60 토큰 (50.0%)')
  expect(result?.text).toContain('1/1 (100.0%) · 평균 2.0회 · 60.0 토큰 · 80.0 ms')
  expect(history.command('s', '--rate ' + code + ' neither')?.text).toContain('0/1 (0.0%)')
  for (let i = 0; i < 99; i++) history.add('s', { full, auto, identical: false })
  expect(history.command('s', '--stats')?.text).toContain('100건 · 평가 0건')
  expect(history.command('s', '--rate ' + code + ' both')?.kind).toBe('error')
})

test('command locale defaults to English and covers all six languages without rewriting model output', async () => {
  const f = fixture('{"pass":true}')
  try {
    const send = (input: string) => f.send(input, 'new-session')
    const first = await send('')
    expect(first.text).toContain('Settings')
    const replies = new Set<string>()
    for (const language of ['en', 'ko', 'zh-Hans', 'fr', 'es', 'hi']) {
      expect((await send('lang ' + language)).kind).toBe('success')
      replies.add((await send('')).text)
      const preview = await send('review shorten this')
      expect(preview.text).toMatch(/\/breeder review confirm [a-f0-9]{8}/)
      expect(preview.text).toContain('/breeder review cancel')
      if (language !== 'ko') expect(preview.text).not.toMatch(/[가-힣]/)
      await send('review cancel')
    }
    expect(replies.size).toBe(6)
    expect(f.calls).toHaveLength(0)
  } finally { f.dispose() }
})

test('embedded manager starts without opening a browser and consumes session requests once', async () => {
  const manager = managerHost()
  const cwd = process.cwd()
  const launch = () => manager.call('local', cwd, { action: 'launch', api: 1 }, AbortSignal.timeout(10000))
  try {
    manager.queue('local', cwd, 'verify', 'test request')
    expect(await launch()).toMatchObject({ mode: 'verify', request: 'test request', path: cwd, linked: false })
    expect(await launch()).not.toHaveProperty('request')
    expect(manager.stop('local', cwd)).toBe(true)
  } finally { manager.dispose() }
}, 15000)

test('idle manager expires and relaunches without dropping queued requests', async () => {
  const manager = managerHost(undefined, 60)
  const cwd = process.cwd()
  const launch = () => manager.call('idle', cwd, { action: 'launch', api: 1 }, AbortSignal.timeout(10000))
  try {
    expect(await launch()).toMatchObject({ path: cwd })
    manager.queue('idle', cwd, 'verify', 'pending')
    await Bun.sleep(1500)
    // stop also clears queued requests, so check expiration on the second launch.
    expect(await launch()).toMatchObject({ request: 'pending' })
    await Bun.sleep(1500)
    expect(manager.stop('idle', cwd)).toBe(false)
  } finally { manager.dispose() }
}, 20000)

test('single draft is opt-in, capped at one call even for complex requests', async () => {
  const f = fixture('{}')
  try {
    const preview = await f.send('review --single analyze code')
    const cmd = preview.text.match(/review confirm [a-f0-9]{8}/)?.[0]
    if (!cmd) throw Error('Missing confirmation')
    expect(f.calls).toHaveLength(0)
    expect((await f.send(cmd)).text).toContain('draft')
    expect((await f.send(cmd)).kind).toBe('error')
    expect(f.calls).toEqual([model])
  } finally { f.dispose() }
})

test('comparison rates a distinct draft separately and records interrupted usage without contents', async () => {
  const result = await compareReview('analyze code', '{"pass":false,"issue":"missing"}')
  expect(result.text).toContain('review --draft')
  const history = comparisonHistory()
  const single = {calls:1,tokens:10,ms:5}
  const full = {calls:3,tokens:40,ms:15}
  const code = history.add('a', {single, full, auto:full, identical:true, draftSame:false})
  history.command('a','--rate '+code+' both')
  expect(history.snapshot('a').metrics.single.rated).toBe(0)
  history.command('a','--draft '+code+' fail')
  expect(history.snapshot('a').metrics.single).toMatchObject({rated:1,wins:0})
  history.interrupt('a',single,'timeout')
  expect(history.snapshot('a').metrics.count).toBe(1)
  expect(history.command('a','--stats')?.text).toContain('timeout')
  history.command('a','--clear')
  expect(history.snapshot('a').interrupted).toHaveLength(0)
  for(let i=0;i<5;i++){
    const key=history.add('a',{single,full,auto:single,identical:false})
    history.command('a','--rate '+key+' both')
    expect(history.snapshot('a').metrics.recommended).toBe(i===4)
    if(i===4) history.command('a','--rate '+key+' full')
  }
  expect(history.snapshot('a').metrics.recommended).toBe(false)
})
