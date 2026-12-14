import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addOutcome, preferences, savePreferences, trend, type Preferences } from '../src/management'
import { readState, projectKey } from '../src/project-state'

test('manager defaults to manual, rejects invalid settings and isolates project outcomes', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-manager-'))
  try {
    const key = projectKey(root)
    const state = readState(root, key)
    const pref = preferences(root, key)
    expect(() => addOutcome(pref, state, 'model', true)).toThrow()
    expect(() => savePreferences(root, key, { ...pref, retention: 0 })).toThrow()
    expect(() => savePreferences(root, key, { ...pref, mode: 'invalid' as Preferences['mode'] })).toThrow()
    pref.mode = 'observe'
    expect(() => addOutcome(pref, state, '', false)).toThrow()
    addOutcome(pref, state, 'model', true)
    savePreferences(root, key, pref)
    expect(preferences(root, key)).toEqual(pref)
    expect(preferences(root, projectKey(root, 'docs')).outcomes).toHaveLength(0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('compare adjacent revisions for one model only, with inclusive 10 point threshold', () => {
  const pref: Preferences = { mode: 'suggest', retention: 30, outcomes: [] }
  const state = { key: 'test', revision: 0, stack: [] }
  for (let i = 0; i < 5; i++) addOutcome(pref, state, 'a', i < 4)
  state.revision++
  for (let i = 0; i < 4; i++) addOutcome(pref, state, 'a', i < 2)
  expect(trend(pref, state, 'a').decline).toBe(false)
  for (let i = 0; i < 6; i++) addOutcome(pref, state, 'a', i < 5)
  expect(trend(pref, state, 'a')).toMatchObject({ decline: true, suggest: true })
  expect(trend(pref, state, 'b').current.total).toBe(0)
  for (let i = 0; i < 3; i++) addOutcome(pref, state, 'b', false)
  expect(trend(pref, state, 'b')).toMatchObject({ decline: false, suggest: true })
  pref.mode = 'observe'
  expect(trend(pref, state, 'b').suggest).toBe(false)
  state.revision++
  expect(trend(pref, state, 'a').current.total).toBe(0)
})
