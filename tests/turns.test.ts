import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { observeTurns } from '../src/turns'
import { projectKey, readState, commitState } from '../src/project-state'
import { preferences, updatePreferences, confirmOutcome, trend } from '../src/management'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'breeder-turns-'))
  const key = projectKey(root)
  const observe = observeTurns(root)
  const read = () => preferences(root, key)
  const session = { id: 'private-session', header: { cwd: root } }
  const send = (type: string, data = {}, id = session.id) => observe({ ...session, id }, { type, data })
  const consent = (auto: boolean) => updatePreferences(root, key, value => { value.mode = 'suggest'; value.auto = auto })
  const message = { message: { source: { model: 'worker' }, content: 'secret' }, usage: { inputTokens: 12, outputTokens: 3 } }
  return { root, key, read, send, consent, message, close: () => rmSync(root, { recursive: true }) }
}

test('legacy settings need new consent, revocation and strategy changes discard active turns', () => {
  const { root, key, read, send, consent, close } = fixture()
  try {
    updatePreferences(root, key, value => { value.mode = 'observe' })
    send('turn/start')
    consent(true)
    send('turn/end')
    send('turn/start')
    consent(false)
    send('turn/end')
    consent(true)
    send('turn/start')
    consent(false)
    consent(true)
    send('turn/end')
    send('turn/start')
    commitState(root, readState(root, key), [])
    send('turn/end')
    expect(read().outcomes).toHaveLength(0)
  } finally { close() }
})

test('isolated sessions, missing usage, cancellation, privacy and one-time confirmation', () => {
  const { root, key, read, send, consent, message, close } = fixture()
  try {
    consent(true)
    send('turn/start')
    send('turn/start', {}, 'other')
    send('assistant/message', message)
    send('assistant/message', message)
    send('assistant/message', message, 'other')
    send('assistant/message', {}, 'other')
    send('tool/result', { isError: true, text: 'secret' })
    send('turn/end', { reason: { kind: 'completed', text: 'secret' } })
    send('turn/end')
    send('turn/end', { reason: { kind: 'aborted' } }, 'other')
    const pref = read()
    const [done, aborted] = pref.outcomes
    expect(pref.outcomes).toHaveLength(2)
    expect(JSON.stringify(pref)).not.toMatch(/secret|private-session/)
    expect(done).toMatchObject({ status: 'unknown', tokens: 30, tools: 1, toolErrors: 1 })
    expect(aborted).toMatchObject({ status: 'cancelled', tokens: null, tools: 0 })
    const summary = () => trend(pref, readState(root, key), 'worker').current
    expect(summary()).toMatchObject({ total: 0, unknown: 1, cancelled: 1, rate: null, tokens: 30 })
    expect(() => confirmOutcome(pref, aborted.id!, 'failure')).toThrow()
    confirmOutcome(pref, done.id!, 'success')
    expect(() => confirmOutcome(pref, done.id!, 'failure')).toThrow()
    expect(summary()).toMatchObject({ total: 1, rate: 1, unknown: 0 })
  } finally { close() }
})

test('repeated errors suggest review without inventing failures or counting partial results', () => {
  const { root, key, read, send, consent, message, close } = fixture()
  try {
    consent(true)
    for (let i = 0; i < 3; i++) {
      send('turn/start')
      send('assistant/message', message)
      send('turn/end', { reason: { kind: 'max-tokens' } })
    }
    const pref = read()
    confirmOutcome(pref, pref.outcomes[0].id!, 'partial')
    expect(trend(pref, readState(root, key), 'worker')).toMatchObject({ suggest: true, current: { partial: 1, total: 0, signals: { limit: 3 } } })
  } finally { close() }
})
