import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { outcomeGroups, addOutcome, preferences, savePreferences, trend, type Preferences } from '../src/management'
import { classify } from '../src/turns'
import { readState, projectKey } from '../src/project-state'

test('deployment results separate experiments, versions, task types and unconfirmed turns', () => {
  const row = { revision:2, deployment:'d', taskType:'feature', strategy:'full', hash:'a', model:'m', at:0 }
  const rated = {...row,source:'confirmed' as const,passed:true}
  const {groups,excluded} = outcomeGroups([
    rated, {...rated,passed:false}, {...row,source:'session',status:'unknown'},
    {...row,source:'session',status:'cancelled'}, {...row,source:'confirmed',status:'partial'},
    {...rated,comparison:'exp'}, {...rated,model:'other'}, {...rated,hash:'b'},
    {...rated,taskType:'docs'}, {...rated,deployment:'other'}, {...rated,source:'manual'},
    {...rated,hash:undefined}, {...rated,taskType:undefined},
  ],'m')
  expect(excluded).toBe(3)
  expect(groups).toHaveLength(5)
  expect(groups.at(-1)).toMatchObject({total:5,confirmed:2,passed:1,unrated:1,interrupted:1,partial:1})
  expect(groups.find(g=>g.experiment)).toMatchObject({experiment:'exp',total:1,direct:false})
})

test('group turns across sessions while keeping experiments and routed traffic separate', () => {
  const row = { revision:2, deployment:'d', taskType:'docs', strategy:'full', hash:'v',
    model:'m', at:0, source:'confirmed' as const, passed:true }
  const sessions = Array.from({length:5}, (_,i) => ({...row,group:String(i),passed:i !== 0}))
  const {groups} = outcomeGroups([
    ...sessions.map(turn => ({...turn,comparison:'a'})),
    ...sessions.map(turn => ({...turn,routed:'a'})),
    {...row,comparison:'b',group:'other'},
  ],'m')
  expect(groups).toHaveLength(3)
  expect(groups.find(g => g.experiment === 'a')).toMatchObject({confirmed:5,passed:4})
  expect(groups.find(g => g.experiment === 'b')).toMatchObject({confirmed:1,passed:1})
  expect(groups.find(g => !g.experiment)).toMatchObject({confirmed:5,passed:4,direct:false})
})

test('route explicit requests only and preserve ambiguous or analysis-only intent', () => {
  expect(classify('로그인 오류 수정해줘')).toBe('bugfix')
  expect(classify('버그 원인만 분석해 줘')).toBeUndefined()
  expect(classify('버그 수정하지 말고 설명해줘')).toBeUndefined()
  expect(classify('기능 추가하고 리팩터링')).toBeUndefined()
  expect(classify('README 퇴고해줘')).toBe('docs')
  expect(classify('Implement search')).toBe('feature')
})

test('recommend only a comparable rollback and require five measured turns per revision', () => {
  const pref: Preferences = { mode: 'suggest', retention: 30, outcomes: [] }
  const state = { key: 'test', revision: 1, stack: [{ id: 'full' as const, hash: '', evidence: '', approvedAt: '' }] }
  for (const revision of [0,1]) for (let i=0; i<5; i++) pref.outcomes.push({ revision, model: 'm', at: i,
    strategy: revision ? 'full' : 'baseline', source: 'confirmed', passed: !revision || i > 0, tokens: revision ? 130 : 100 })
  expect(trend(pref, state, 'm')).toMatchObject({ restore: 'baseline', tokenSpike: true })
  pref.outcomes[0].strategy = 'other'
  pref.outcomes[0].tokens = null
  expect(trend(pref, state, 'm')).toMatchObject({ restore: null, tokenSpike: false })
})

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
