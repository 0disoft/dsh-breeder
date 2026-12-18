import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultFor, loadDefaults, packageDefault, type DefaultReview } from '../src/default-policy'
import { registerProject } from '../src/project-plugin'
import { deployment, digest, projectKey, readState } from '../src/project-state'
import { preferences, updatePreferences } from '../src/management'
import { strategyDefinition, strategies } from '../src/strategy'
import { versions } from '../src/versions'
import { caseDigest } from '../src/library'
import { resolveDecision } from '../src/turns'

const review: DefaultReview = {
  schema: 1, release: '3.10.0', model: 'host@worker', task: 'general', execution: 'system-prompt',
  strategy: 'boundary', definition: digest(strategyDefinition('boundary')), compatibility: versions,
  evidence: { approved: true, independent: true, online: true, report: digest('fixture'), pairedTasks: 10,
    baseline: { passed: 7, tokens: 500, costUsd: null }, candidate: { passed: 8, tokens: 510, costUsd: null } }
}
const item = packageDefault(review)
const catalog = loadDefaults([item])

test('only reviewed, compatible single instructions with matching fingerprints load', () => {
  expect(catalog).toEqual([item])
  const privateReview = { ...review, answers: 'private' }
  expect(packageDefault(privateReview)).toEqual(item)
  expect(loadDefaults([{ ...item, task: 'docs' }, { ...item, fingerprint: 'bad' }])).toEqual([])
  for (const invalid of [
    { model: 'offline-replay' }, { strategy: 'full', definition: digest(strategyDefinition('full')) },
    { definition: 'bad' }, { execution: 'workflow' }, { compatibility: { ...versions, policy: 0 } },
    ...[{ approved: false }, { independent: false }, { online: false }, { pairedTasks: 4 },
      { candidate: review.evidence.baseline }].map(change => ({ evidence: { ...review.evidence, ...change } }))
  ]) expect(() => packageDefault(JSON.parse(JSON.stringify({ ...review, ...invalid })))).toThrow()
})

test('task specificity, ambiguity and exact provider matching', () => {
  const docs = packageDefault({ ...review, task: 'docs' })
  expect(defaultFor(review.model, 'docs:compat', [item, docs])).toEqual(docs)
  expect(defaultFor(review.model, 'docs', [docs, docs])).toBeUndefined()
  expect(defaultFor('worker', 'docs', [docs])).toBeUndefined()
  expect(defaultFor(review.model, undefined, [docs])).toBeUndefined()
  expect(defaultFor(review.model, 'feature', [docs, item])).toEqual(item)
})

test('project prompt pins defaults without approvals or automatic consent and records actual strategy only on opt-in', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-default-'))
  try {
    const key = projectKey(root)
    const session = { id: 'one', header: { cwd: root } }
    type Host = Parameters<typeof registerProject>[0]
    let send!: Parameters<Host['on']>[1]
    let render!: Parameters<Host['systemPrompt']['section']>[0]['text']
    registerProject({ on(_, listener) { send = listener }, systemPrompt: { section(s) { render = s.text } } }, root, catalog)
    const prompt = (model = 'worker') => render({ session, modelSelection: { provider: 'host', model } })
    const event = (type: string, data = {}) => send(session, { type, data })
    event('turn/start')
    expect(prompt()).toBe(strategies.boundary)
    updatePreferences(root, key, p => { p.defaultsEnabled = false })
    expect(prompt()).toBe(strategies.boundary)
    expect(prompt('other')).toBe('')
    event('turn/end')
    expect(preferences(root, key).outcomes).toEqual([])
    event('turn/start')
    expect(prompt()).toBe('')
    event('turn/end')
    updatePreferences(root, key, p => { p.defaultsEnabled = true; p.mode = 'observe'; p.auto = true })
    event('turn/start')
    expect(prompt()).toBe(strategies.boundary)
    event('assistant/message', { message: { source: { model: 'worker', provider: 'host' } } })
    event('turn/end')
    expect(preferences(root, key).outcomes).toMatchObject([{ policy: item.fingerprint, strategy: 'boundary' }])
    expect(readState(root, key)).toEqual({ key, revision: 0, stack: [] })
  } finally { rmSync(root, { recursive: true }) }
})

test('explicit project choices, rollback and live comparisons take precedence', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-precedence-'))
  try {
    const key = projectKey(root)
    const model = review.model
    const approval = { id: 'contract' as const, hash: digest(strategies.contract), approvedAt: '', evidence: 'approved',
      scope: key, model, goal: 'quality', versions, verifiedAt: '', cases: caseDigest(root, key) }
    const state = readState(root, key)
    const decide = () => resolveDecision(root, state, 'one', model, undefined, catalog)
    expect(decide()?.mode).toBe('default')
    state.revision = 2
    expect(decide()).toBeUndefined()
    state.stack.push(approval)
    expect(decide()).toBeUndefined()
    state.library = [approval]
    state.policies = [approval]
    expect(decide()?.mode).toBe('policy')
    state.stack.push({ ...approval, id: 'reproduce', hash: digest(strategies.reproduce) })
    updatePreferences(root, key, p => {
      p.mode = 'observe'
      p.auto = true
      p.comparisons = [{ id: 'live', mode: 'compare', model, deployment: deployment(state),
        percent: 50, secret: 'test', control: 'reproduce', candidate: 'contract' }]
    })
    expect(decide()?.mode).toBe('compare')
  } finally { rmSync(root, { recursive: true }) }
})
