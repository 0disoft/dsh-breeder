import {selectDefaults} from '../scripts/select-defaults'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reviewDefault, type Validation } from '../scripts/review-default'
import { defaults, goals, releaseCatalog, defaultFor, loadDefaults, packageDefault, type DefaultReview } from '../src/default-policy'
import { registerProject } from '../src/project-plugin'
import { deployment, digest, projectKey, readState } from '../src/project-state'
import { preferences, updatePreferences } from '../src/management'
import { strategyDefinition, strategies } from '../src/strategy'
import { versions } from '../src/versions'
import { caseDigest } from '../src/library'
import { projectSettings } from '../src/harness-settings'
import { planInstruction, resolveDecision } from '../src/turns'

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

test('late end from another turn preserves the active instruction and recorded strategy', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-late-end-'))
  try {
    const key = projectKey(root)
    updatePreferences(root, key, p => { p.mode = 'observe'; p.auto = true })
    const session = { id: 'one', header: { cwd: root } }
    type Host = Parameters<typeof registerProject>[0]
    let send!: Parameters<Host['on']>[1]
    let render!: Parameters<Host['systemPrompt']['section']>[0]['text']
    registerProject({ on(_, listener) { send = listener }, systemPrompt: { section(s) { render = s.text } } }, root, catalog)
    const source = { provider: 'host', model: 'worker' }
    const event = (type: string, data = {}) => send(session, { type, data })
    event('turn/start', { turn: 2 })
    expect(render({ session, modelSelection: source })).toBe(strategies.boundary)
    event('assistant/message', { turn: 2, message: { source } })
    event('turn/end', { turn: 1 })
    expect(preferences(root, key).outcomes).toHaveLength(0)
    updatePreferences(root, key, p => { p.defaultsEnabled = false })
    expect(render({ session, modelSelection: source })).toBe(strategies.boundary)
    event('turn/end', { turn: 2 })
    expect(preferences(root, key).outcomes).toMatchObject([{ policy: item.fingerprint, strategy: 'boundary' }])
    event('turn/start', { turn: 3 })
    expect(render({ session, modelSelection: source })).toBe('')
    event('turn/end', { turn: 3 })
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
    const before = preferences(root, key)
    const plan = planInstruction(root, state, 'one', model, undefined, catalog)
    expect(plan).toMatchObject({ source: 'compare', reason: 'experiment', strategy: decide()?.strategy })
    expect(preferences(root, key)).toEqual(before)
  } finally { rmSync(root, { recursive: true }) }
})

test('project preview follows shared preferences, preserves explicit choices and rejects stale restores', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-shared-'))
  const other = mkdtempSync(join(tmpdir(), 'breeder-other-'))
  try {
    const read = (cwd: string) => projectSettings(root, cwd, { action: 'read' },
      { cwd, model: review.model, source: 'baseline', strategy: 'baseline' }, catalog, 'one')
    const change = (before: ReturnType<typeof read>, action: string, enabled?: boolean | null) =>
      projectSettings(root, root, { action, key: before.key, previousShared: before.shared,
        previousOverride: before.override, enabled })
    const initial = read(root)
    expect(initial.preview).toMatchObject({ strategy: 'boundary', source: 'default', reason: 'match' })
    expect(initial.preview.task).toBeUndefined()
    expect(initial.override).toBeNull()
    change(initial, 'shared', false)
    expect(read(other).preview.reason).toBe('off')
    expect(() => change(initial, 'restore')).toThrow('Stale')
    expect(() => change(read(other), 'override', true)).toThrow('Invalid')
    updatePreferences(root, initial.key, pref => {
      pref.auto = true
      pref.mode = 'observe'
      pref.defaultsEnabled = true
    })
    const explicit = read(root)
    expect(explicit.enabled).toBe(true)
    const consent = preferences(root, initial.key).consentId
    expect(consent).toBeTruthy()
    change(explicit, 'override', null)
    expect(read(root).enabled).toBe(false)
    const inherited = read(root)
    change(inherited, 'override', false)
    expect(() => change(inherited, 'override', true)).toThrow('Stale')
    change(read(root), 'restore')
    expect(read(root)).toMatchObject({ shared: true, override: null, preview: initial.preview })
    expect(read(other).enabled).toBe(true)
    expect(preferences(root, initial.key)).toMatchObject({ auto: true, mode: 'observe', consentId: consent })
    const rolledBack = { ...readState(root, initial.key), revision: 2 }
    expect(planInstruction(root, rolledBack, 'one', review.model, undefined, catalog))
      .toMatchObject({ strategy: 'baseline', reason: 'rollback' })
  } finally {
    rmSync(root, { recursive: true })
    rmSync(other, { recursive: true })
  }
})

function validationReport(): Validation {
  const { schema, model, task, execution, strategy, definition, compatibility } = review
  return {
    schema, model, task, execution, strategy, definition, compatibility,
    online: true, independent: true, discovery: [digest('training')],
    validation: Array.from({ length: 5 }, (_, i) => ({
      taskHash: digest('task' + i),
      baseline: { model, strategy: 'baseline', passed: i < 3, tokens: 100, elapsedMs: 200 },
      candidate: { model, strategy, passed: true, tokens: 90, elapsedMs: 150 },
    })),
  }
}

test('review binds the approved report to matched outcomes and publishes aggregate evidence only', () => {
  const data = validationReport()
  const hash = digest(JSON.stringify(data))
  const entry = reviewDefault(data, hash)
  expect(releaseCatalog([entry, item, { ...entry, extra: 'private' }])).toEqual([entry])
  expect(entry.evidence).toMatchObject({ pairedTasks: 5, baseline: { passed: 3, tokens: 500 },
    candidate: { passed: 5, tokens: 450 }, holdout: { regressions: 0, elapsedMs: { baseline: 1000, candidate: 750 } } })
  expect(JSON.stringify(entry)).not.toContain(data.validation[0].taskHash)
  const root = mkdtempSync(join(tmpdir(), 'breeder-catalog-'))
  try {
    const state = projectSettings(root, root, { action: 'read' }, undefined, releaseCatalog([entry]))
    expect(state.policies[0]).toMatchObject({ report: hash, pairedTasks: 5, instruction: strategies.boundary,
      elapsedMs: { baseline: 1000, candidate: 750 } })
  } finally { rmSync(root, { recursive: true }) }
  delete data.validation[0].candidate.elapsedMs
  expect(() => reviewDefault(data, hash)).toThrow('Review this report')
  expect(reviewDefault(data, digest(JSON.stringify(data))).evidence.holdout?.elapsedMs).toBeUndefined()
})

test('reject regressions even with a net gain, repeated or leaked tasks and mismatched arms', () => {
  const mutations: ((data: Validation) => void)[] = [
    data => { data.validation[0].candidate.passed = false },
    data => { data.discovery.push(data.validation[0].taskHash) },
    data => { data.validation[0].taskHash = data.validation[1].taskHash },
    data => { data.validation[0].candidate.model = 'another' },
    data => { data.validation[0].baseline.strategy = 'full' },
    data => { data.validation.pop() },
    data => { data.validation[0].candidate.tokens = 0 },
    data => { data.validation[0].baseline.elapsedMs = -1 },
  ]
  for (const mutate of mutations) {
    const data = validationReport()
    mutate(data)
    expect(() => reviewDefault(data, digest(JSON.stringify(data)))).toThrow()
  }
})

test('goals compete only on identical holdout and baseline observations', () => {
  function candidate(strategy: 'boundary' | 'contract' | 'reproduce', tokens: number[], wins: number, mismatch = false) {
    const data = validationReport()
    data.strategy = strategy
    data.definition = digest(strategyDefinition(strategy))
    data.validation.forEach(({ candidate }, i) => Object.assign(candidate, { strategy, tokens: tokens[i], passed: i < wins }))
    if (mismatch) data.validation[0].baseline.tokens++
    return reviewDefault(data, digest(JSON.stringify(data)))
  }
  const quality = candidate('boundary', [90,90,90,90,90], 5)
  const balanced = candidate('contract', [120,60,60,60,60], 5)
  const economy = candidate('reproduce', [50,50,50,50,50], 4)
  const items = releaseCatalog([quality, economy, balanced])
  expect(items).toHaveLength(3)
  expect(defaultFor(review.model, undefined, items)).toEqual(balanced)
  expect(defaultFor(review.model, undefined, items, { goal: 'quality' })).toEqual(quality)
  expect(defaultFor(review.model, undefined, items, { goal: 'economy' })).toEqual(economy)
  expect(defaultFor(review.model, undefined, items, { goal: 'economy', fingerprint: quality.fingerprint })).toEqual(quality)
  expect(defaultFor(review.model, undefined, [quality, candidate('contract', [60,60,60,60,60], 5, true)])).toBeUndefined()
})

test('release selection keeps only verified goal winners and rejects mixed evaluation sets', () => {
  const model = 'deepseek-account@deepseek-v4.1-flash-1214'
  function approved(strategy:'boundary'|'contract'|'reproduce', tokens:number, wins:number, target=model, offset=0) {
    const data = validationReport()
    Object.assign(data,{model:target,strategy,definition:digest(strategyDefinition(strategy))})
    data.validation.forEach(({baseline,candidate},i)=>{
      baseline.model=target
      baseline.tokens+=offset
      Object.assign(candidate,{model:target,strategy,tokens,passed:i<wins})
    })
    return reviewDefault(data,digest(JSON.stringify(data)))
  }
  const quality=approved('boundary',90,5)
  const economy=approved('reproduce',50,4)
  const weaker=approved('contract',85,4)
  const result=selectDefaults([weaker,quality,economy])
  expect(result).toHaveLength(2)
  expect(defaultFor(model,undefined,result)).toEqual(quality)
  expect(defaultFor(model,undefined,result,{goal:'economy'})).toEqual(economy)
  expect(()=>selectDefaults([quality,approved('contract',85,4,model,1)])).toThrow('identical')
  expect(()=>selectDefaults([approved('boundary',90,5,'deepseek-flash')])).toThrow('1214')
  expect(()=>selectDefaults([{...quality,fingerprint:'invalid'}])).toThrow()
  expect(()=>selectDefaults([])).toThrow()
})

test('installed Flash defaults apply on the first project turn, with no experiment or extra calls', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-flash-'))
  try {
    const session = {id:'first',header:{cwd:root}}
    type Host = Parameters<typeof registerProject>[0]
    let render!: Parameters<Host['systemPrompt']['section']>[0]['text']
    registerProject({on(){},systemPrompt:{section(s){render=s.text}}},root,defaults)
    for (const provider of ['deepseek-account','deepseek']) {
      for (const model of ['deepseek-flash','deepseek-v4.1-flash-1214']) {
        const key = provider+'@'+model
        const prompt = render({session,modelSelection:{provider,model}})
        expect(prompt).toBe('Preserve existing behavior; make the smallest change and emit minimal output.')
        for (const goal of goals) {
          const state = projectSettings(root,root,{action:'read'},{cwd:root,model:key,source:'default',strategy:'doc:baseline:~planning3'},defaults,session.id,{goal})
          expect(state.preview).toMatchObject({strategy:'doc:baseline:~planning3',source:'default'})
          expect(state.sameWinner).toBe(true)
          expect(state.policies[0].pairedTasks).toBe(18)
        }
      }
    }
    const general = strategies['doc:baseline:~planning3']
    for (const [provider,model] of [
      ['commandcode','deepseek/deepseek-v4.1-flash'], ['other','deepseek-flash'],
      ['deepseek-account','deepseek-v4.1-flash-1017'], ['local','my model@q4'], ['custom','vendor/model'],
    ]) {
      expect(render({session,modelSelection:{provider,model}})).toBe(general)
      const key = provider+'@'+model
      expect(defaultFor(key)).toBeUndefined()
      for (const goal of goals) {
        const preview = projectSettings(root,root,{action:'read'},{cwd:root,model:key,source:'default',strategy:'doc:baseline:~planning3'},defaults,session.id,{goal})
        expect(preview.preview).toMatchObject({source:'default',strategy:'doc:baseline:~planning3'})
        expect(preview.sameWinner).toBe(true)
      }
    }
    expect(render({session})).toBe('')
    updatePreferences(root,projectKey(root),p=>{p.defaultsEnabled=false})
    expect(render({session,modelSelection:{provider:'deepseek-account',model:'deepseek-flash'}})).toBe('')
    expect(render({session,modelSelection:{provider:'commandcode',model:'deepseek/deepseek-v4.1-flash'}})).toBe('')
  } finally {rmSync(root,{recursive:true})}
})

test('task defaults require a matching bundled reference and respect local routing opt-out', () => {
  const base = defaults.find(item => item.task === 'general')!
  const data = validationReport()
  data.task = 'bugfix'
  data.model = base.model
  data.strategy = 'doc:baseline:~planning6'
  data.definition = digest(strategyDefinition(data.strategy))
  data.referenceStrategy = base.strategy
  for (const row of data.validation) {
    row.baseline.model = row.candidate.model = base.model
    row.baseline.strategy = base.strategy
    row.candidate.strategy = data.strategy
  }
  const approve = () => reviewDefault(data,digest(JSON.stringify(data)))
  expect(approve).toThrow('bundled general')
  data.referenceFingerprint = base.fingerprint
  const scoped = approve()
  expect(releaseCatalog([scoped])).toEqual([])
  const merged = selectDefaults([scoped])
  expect(releaseCatalog(merged)).toEqual(merged)
  expect(defaultFor(base.model,undefined,merged)).toEqual(base)
  expect(defaultFor(base.model,'bugfix:compat',merged)).toEqual(scoped)
  const root = mkdtempSync(join(tmpdir(),'breeder-scoped-'))
  try {
    const session = {id:'scoped',header:{cwd:root}}
    type Host = Parameters<typeof registerProject>[0]
    let send!: Parameters<Host['on']>[1]
    let render!: Parameters<Host['systemPrompt']['section']>[0]['text']
    registerProject({on(_,listener){send=listener},systemPrompt:{section(s){render=s.text}}},root,merged)
    function turn(text:string,outcome='consumed') {
      const event = (type:string,data={}) => send(session,{type,data})
      event('agent/inbox/spliced',{target:'next-turn',inserted:[{source:{kind:'user'},content:[{text}]}]})
      event('turn/start')
      event('agent/inbox/spliced',{target:'next-turn',removedCount:1,outcome})
      const result = render({session,modelSelection:{provider:'deepseek-account',model:'deepseek-flash'}})
      event('turn/end')
      return result
    }
    expect(turn('Fix the bug')).toBe(strategies[scoped.strategy])
    expect(turn('hello')).toBe(strategies[base.strategy])
    expect(turn('Fix the bug','canceled')).toBe(strategies[base.strategy])
    updatePreferences(root,projectKey(root),p=>{p.routing=false})
    expect(turn('Fix the bug')).toBe(strategies[base.strategy])
  } finally { rmSync(root,{recursive:true,force:true}) }
})

test('paired review uses identical voting and only repeats unstable tasks', () => {
  const data = validationReport()
  data.protocol = 'paired-majority-v1'
  function run(passed:boolean,tokens:number) {
    return {passed,tokens,elapsedMs:10}
  }
  for (const {baseline,candidate} of data.validation) {
    baseline.attempts = [run(true,50),run(true,50)]
    candidate.attempts = [run(true,45),run(true,45)]
    baseline.passed = true
    baseline.elapsedMs = candidate.elapsedMs = 20
  }
  const approve = () => reviewDefault(data,digest(JSON.stringify(data)))
  expect(approve().evidence.candidate.passed).toBe(5)
  const {baseline,candidate} = data.validation[0]
  baseline.attempts![1].passed = false
  expect(approve).toThrow('repetitions')
  candidate.attempts![1].passed = false
  baseline.attempts!.push(run(true,50))
  expect(approve).toThrow('repetitions')
  candidate.attempts!.push(run(true,45))
  expect(approve).toThrow('summary')
  baseline.tokens=150
  candidate.tokens=135
  baseline.elapsedMs=candidate.elapsedMs=30
  expect(approve().evidence.candidate).toMatchObject({passed:5,tokens:495})
  baseline.attempts![1].passed=true
  expect(approve).toThrow('Lower candidate success rate')
  candidate.attempts![1].passed=true
  expect(approve).toThrow('repetitions')
  data.protocol='fixed-three-v1'
  expect(approve).toThrow('repetitions')
  for (const {baseline,candidate} of data.validation.slice(1)) {
    baseline.attempts!.push(run(true,50))
    candidate.attempts!.push(run(true,45))
    baseline.tokens=150
    candidate.tokens=135
    baseline.elapsedMs=candidate.elapsedMs=30
  }
  expect(approve().evidence.candidate).toMatchObject({passed:5,tokens:675})
  candidate.attempts![2].passed=false
  expect(approve).toThrow('Lower candidate success rate')
  candidate.attempts![2].passed=true
  delete data.protocol
  expect(approve).toThrow('protocol')
  data.strategy='doc:baseline:~planning8'
  expect(approve).toThrow('repeated review')
})
