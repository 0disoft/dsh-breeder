import { expect, test } from 'bun:test'
import { apply, strategies, type Usage } from '../src/index'

type Scope = Parameters<typeof apply>[0]
function fixture() {
  const results: Array<Usage | null> = []
  const sections: string[] = []
  let listener: Parameters<Scope['on']>[1]
  const scope: Scope = {
    systemPrompt: { section: section => { sections.push(section.text) } },
    on: (_, callback) => { listener = callback },
  }
  apply(scope, { sessionId: 'one', strategy: 'boundary', onEnd: result => results.push(result.usage) })
  return {
    sections, results,
    message(usage?: Usage, id = 'one') {
      listener({ id }, { type: 'assistant/message', data: { usage } })
    },
    end(id = 'one') {
      listener({ id }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    },
  }
}

test('isolates session events, sums messages and resets per turn', () => {
  const trial = fixture()
  expect(trial.sections).toEqual([strategies.boundary])
  trial.message({ inputTokens: 100, outputTokens: 50 }, 'another')
  trial.end('another')
  trial.message({ inputTokens: 5, outputTokens: 2 })
  trial.message({ inputTokens: 6, outputTokens: 1 })
  trial.end()
  trial.end()
  expect(trial.results).toEqual([{ inputTokens: 11, outputTokens: 3 }, null])
})

test('missing or invalid measurements are unknown, not zero or a partial sum', () => {
  const trial = fixture()
  trial.message()
  trial.message({ inputTokens: 1, outputTokens: 3 })
  trial.end()
  trial.message({ inputTokens: -1, outputTokens: 1 })
  trial.end()
  trial.message({ inputTokens: 0, outputTokens: 0 })
  trial.end()
  expect(trial.results).toEqual([null, null, { inputTokens: 0, outputTokens: 0 }])
})

test('rejects an unrecognized strategy before installing hooks', () => {
  expect(() => apply({} as Scope, {
    sessionId: 'one', strategy: 'constructor' as keyof typeof strategies, onEnd() {},
  })).toThrow('known strategy')
})
