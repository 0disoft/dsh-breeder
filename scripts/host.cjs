const assert = require('node:assert/strict')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const breeder = require('../dist/index.js')
const root = path.join(path.dirname(process.execPath), process.platform === 'darwin' ? '../Resources' : 'resources', 'app.asar/dsh/node_modules/@deepseek-ai')
const load = name => require(path.join(root, name, 'lib/index.js'))
const { Context } = load('cordis')
const { LlmAdapter, createUserMessage } = load('dsh-llm')
const projectProbe = process.argv[3] === '--project-probe'
const version = require(path.join(root, 'dsh-agent/package.json')).version

class OfflineModel extends LlmAdapter {
  constructor(replay) {
    super()
    this.replay = replay
  }

  requests = []
  blocked = Promise.withResolvers()
  active = 0

  async resolveModel(provider, model) {
    return { provider, id: model, name: model }
  }

  async *stream(options) {
    this.active++
    try {
      const texts = role => options.messages.filter(message => message.role === role)
        .flatMap(message => message.content.map(block => block.text))
      this.requests.push({
        strategies: texts('system').filter(text => Object.values(breeder.strategies).includes(text) || text === breeder.strategies[this.replay?.strategy]),
        tasks: texts('user'),
      })
      if (!this.replay && this.requests.length === 1) {
        this.blocked.resolve()
        await new Promise(resolve => {
          if (options.signal.aborted) resolve()
          else options.signal.addEventListener('abort', resolve, { once: true })
        })
        return
      }
      let text = this.replay?.answer ?? 'OK'
      let usage = { inputTokens: 11, outputTokens: 2 }
      if (this.replay?.lab) {
        const response = await require('./lab.cjs').respond(this.replay, options, this.requests.length)
        text = response.text
        usage = response.usage
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      if (usage) yield { type: 'usage', usage }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } finally {
      this.active--
    }
  }
}

async function probe(replay) {
  const ctx = new Context()
  const model = new OfflineModel(replay)
  const handles = []
  const reports = []
  async function start(strategy, text) {
    const sessionId = randomUUID()
    const handle = await ctx.agents.create({
      sessionId,
      meta: projectProbe ? { cwd: replay.cwd } : undefined,
      agentOptions: { provider: 'offline', model: 'fixture' },
      async setup(scope) {
        await scope.plugin(breeder, {
          sessionId, strategy,
          onEnd: result => reports.push({ strategy, ...result }),
        })
      },
    })
    handles.push(handle)
    if (replay) {
      handle.agent.ctx.on('session/event', (session, event) => {
        if (session.id === sessionId && event.type === 'assistant/message') {
          replay.messages.push(event.data.message.content)
        }
      })
      handle.agent.ctx.on('tools/result', () => { replay.toolCalls++ })
    }
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    return handle.agent
  }
  try {
    for (const service of ['llm', 'session-store', 'session-data-persisted', 'session-projection',
      'system-prompt', 'tools', 'tool-registry-native', 'agent', 'agent-loop']) {
      const mod = load('dsh-' + service)
      await ctx.plugin(mod.default ?? mod, {})
    }
    if (projectProbe) {
      await ctx.plugin(load('dsh-commands').default,{})
      const routes = new Set()
      const registerServer = () => ctx.provide('webServer', {
        register(route) {
          routes.add(route.path)
          return () => routes.delete(route.path)
        },
      })
      await ctx.plugin(load('dsh-client-connection'), {})
      if (replay.strategy === 'baseline') registerServer()
      await ctx.plugin(require('..'))
      if (replay.strategy !== 'baseline') registerServer()
      await new Promise(resolve => setImmediate(resolve))
      assert.ok(routes.has('/dsh-breeder'), 'Breeder settings route unavailable')
    }
    ctx.llm.registerAdapter(['offline'], model)
    if (replay) {
      const agent = await start(projectProbe ? 'baseline' : replay.strategy, replay.task)
      await agent.whenIdle()
      if (projectProbe) {
        const command = ctx.commands.find(agent,'breeder')
        assert.ok(command, 'Breeder command unavailable')
        if (replay.task === 'project probe' && replay.strategy === 'full') {
          const outcome = await ctx.commands.execute(agent, '/breeder status', [], new AbortController().signal)
          assert.equal(outcome.result.kind,'success',outcome.result.text)
        }
      }
      const instruction = breeder.strategies[replay.strategy]
      if (replay.lab) {
        assert.deepEqual(model.requests[0].strategies, instruction ? [instruction] : [])
        const result = await require('./lab.cjs').run(agent, replay, reports, createUserMessage)
        return { host: version, ...result }
      }
      assert.deepEqual(model.requests, [{ strategies: instruction ? [instruction] : [], tasks: [replay.task] }])
      assert.equal(reports.length, 1)
      assert.equal(reports[0].reason.kind, 'completed')
      assert.equal(model.active, 0)
      assert.equal(replay.messages.length, 1)
      const [block] = replay.messages[0]
      assert.equal(block.type, 'text')
      return { host: version, usage: reports[0].usage, toolCalls: replay.toolCalls, patch: JSON.parse(block.text) }
    }
    const first = await start('reproduce', 'task-alpha')
    await model.blocked.promise
    const second = await start('boundary', 'task-beta')
    await second.whenIdle()
    first.cancel({ kind: 'user' })
    await first.whenIdle()
    assert.deepEqual(model.requests, [
      { strategies: [breeder.strategies.reproduce], tasks: ['task-alpha'] },
      { strategies: [breeder.strategies.boundary], tasks: ['task-beta'] },
    ])
    assert.equal(reports.length, 2)
    const completed = reports.find(report => report.strategy === 'boundary')
    const cancelled = reports.find(report => report.strategy === 'reproduce')
    assert.equal(completed.reason.kind, 'completed')
    assert.deepEqual(completed.usage, { inputTokens: 11, outputTokens: 2 })
    assert.equal(cancelled.reason.kind, 'aborted')
    assert.equal(cancelled.usage, null)
    assert.equal(model.active, 0)
  } finally {
    try {
      await Promise.all(handles.map(handle => handle.dispose()))
      if (handles.length) {
        assert.equal(ctx.agents.list().length, 0)
        assert.equal(ctx.sessions.list().length, 0)
      }
    } finally {
      await ctx.fiber.dispose()
    }
  }
  console.log(JSON.stringify({ version, model: 'offline', isolatedSessions: 2, reports, remaining: 0 }))
}

// The benchmark parent enforces its own configurable deadline.
const watchdog = process.argv[2] === '--replay' ? undefined : setTimeout(() => {
  console.error('Probe timed out')
  process.exit(1)
}, 8000)
const replay = process.argv[2] === '--replay'
  ? { ...JSON.parse(require('node:fs').readFileSync(0, 'utf8')), messages: [], toolCalls: 0 }
  : null
probe(replay).then(result => {
  console.log(replay ? JSON.stringify(result) : 'BREEDER_PROBE_OK')
}).catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => clearTimeout(watchdog))
