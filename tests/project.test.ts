import { available, modelKey, policyFor, updateLibrary } from '../src/library'
import { alternative, assignment, configure } from '../src/live'
import type { Preferences } from '../src/management'
import { classify } from '../src/turns'

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { importCases } from '../src/observations'
import { validationPlan } from '../src/project-validation'
import { browserCommand, desktopPaths } from '../scripts/desktop'
import { evolve } from '../src/evolve'
import { active, commitState, deployment, digest, projectKey, readState } from '../src/project-state'
import { matchedDecline, outcomeGroups, type Outcome } from '../src/management'
import { planInstruction } from '../src/turns'
import { approve, review, rollback, rollbackPlan } from '../src/project'
import { strategies } from '../src/index'
import replay from '../scripts/breed.json'

let root: string
let key: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'breeder-state-'))
  key = projectKey(root)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

async function experiment(current: 'baseline' | 'contract' = 'baseline', validationRepeats = 1) {
  const run = await evolve({ seed: 42, budget: 7, timeoutMs: 1000, current, validationRepeats }, request => {
    const variant = replay[request.id as keyof typeof replay].combined
    return { host: 'test', patch: request.strategy === 'full' ? { 'solution.ts': variant } : {},
      usage: null, toolCalls: 0 }
  }, async () => ({ id: 'full', usage: null }))
  const state = readState(root, key)
  return { runId: 'fixture.1', revision: state.revision, deployment: deployment(state), kind: 'evolution', model: 'offline-replay', project: key, ...run }
}

test('platform launchers do not interpolate addresses into shell commands', () => {
  const address = 'http://127.0.0.1:8000/#test'
  expect(browserCommand('darwin', address)).toEqual(['open', address])
  expect(browserCommand('linux', address)).toEqual(['xdg-open', address])
  expect(browserCommand('win32', address).at(-1)).toBe(address)
  expect(desktopPaths('darwin', '/Users/test')[0]).toContain('MacOS')
  expect(desktopPaths('linux', '/home/test')).toContain('/usr/bin/deepseek-harness')
})

test('approved private checks gate recommendations and invalidate stale approvals', async () => {
  const run = await experiment()
  const cases = [{ task: 'pages', input: 37, expected: 4 }]
  const preview = importCases(root, key, cases)
  expect(validationPlan(root, key)).toBeUndefined()
  expect(() => importCases(root, key, cases, 'invalid')).toThrow()
  importCases(root, key, cases, preview.approval)
  expect(() => importCases(root, key, [{ ...cases[0], expected: 5 }])).toThrow()
  expect(() => review(root, key, true, JSON.stringify(run))).toThrow()
  const { spec } = validationPlan(root, key)!
  run.options.projectSpec = spec
  expect(() => review(root, key, true, JSON.stringify(run))).toThrow()
  const rows = ['baseline', 'full'].map(strategy => ({ task: 'pages', strategy, passed: true, verified: true,
    reproduced: true, checks: Array(spec.sizes[0]).fill(true), requests: 5 }))
  run.projectCheck = { hash: spec.hash, version: 'fixture', rows }
  const source = JSON.stringify(run)
  const plan = review(root, key, true, source)
  rows[1].checks[0] = false
  expect(() => review(root, key, true, JSON.stringify(run))).toThrow()
  const next = [{ task: 'pages', input: 48, expected: 4 }]
  importCases(root, key, next, importCases(root, key, next).approval)
  expect(() => approve(root, key, true, source, plan.approval)).toThrow()
})

test('review is read-only and binds approval to project, evidence, strategy and revision', async () => {
  const source = JSON.stringify(await experiment())
  const plan = review(root, key, true, source)
  expect(plan.counts).toEqual([0, 4])
  expect(plan.hash).toBe(digest(strategies.full))
  expect(readState(root, key).revision).toBe(0)
  expect(() => approve(root, key, true, source, '')).toThrow()
  expect(() => approve(root, key, true, source + ' ', plan.approval)).toThrow()
  expect(() => approve(root, digest('other'), true, source, plan.approval)).toThrow()
  const applied = approve(root, key, true, source, plan.approval)
  expect(active(applied)).toBe('full')
  expect(() => rollback(root, key, true, plan.approval)).toThrow()
  const rows: Outcome[] = []
  for (const state of [readState(root,digest('other')),applied]) {
    const strategy = active(state)
    for (let i=0;i<5;i++) rows.push({
      model:'m', taskType:'feature', strategy, revision:state.revision, at:i, source:'confirmed',
      deployment:deployment(state), hash:digest(strategies[strategy]), passed:strategy==='baseline' || i>0,
    })
  }
  const decline = () => matchedDecline(outcomeGroups(rows,'m').groups,applied)
  expect(decline()).toBe(false)
  for (const row of rows.slice(0,5)) row.deployment = deployment({key,revision:0,stack:[]})
  expect(decline()).toBe(true)
  rows[0].taskType = 'docs'
  expect(decline()).toBe(false)
  const preview = rollbackPlan(applied,true)
  const other = readState(root,digest('other'))
  expect(preview.preview).toMatchObject({current:{strategy:'full'},next:{strategy:'baseline'}})
  expect(() => rollback(root,other.key,true,preview.approval)).toThrow()
  const restored = rollback(root, key, true, preview.approval)
  expect(active(restored)).toBe('baseline')
  expect(planInstruction(root,readState(root,key),'next','model').strategy).toBe(preview.preview.next.strategy)
  expect(readState(root,other.key)).toEqual(other)
  expect(() => rollback(root,key,true,preview.approval)).toThrow()
  expect(restored.history.map(item => item.kind)).toEqual(['apply','rollback'])
  expect(() => review(root,key,true,source)).toThrow()
  expect(() => approve(root, key, true, source, plan.approval)).toThrow()
  expect(() => rollbackPlan(restored, true)).toThrow()
})

test('restoration requires a ten-point decline in comparable confirmed turns on both deployments', () => {
  const selection = (id: 'contract' | 'full') => ({
    id, hash: digest(strategies[id]), evidence: id, approvedAt: '2026-01-01',
  })
  const prior = commitState(root, readState(root, key), [selection('contract')])
  const current = commitState(root, prior, [...prior.stack, selection('full')])
  function turns(state: typeof current, total: number, wins: number): Outcome[] {
    const strategy = active(state)
    return Array.from({length: total}, (_, i) => ({
      deployment: deployment(state), revision: state.revision, model: 'worker', taskType: 'docs',
      strategy, hash: digest(strategies[strategy]), at: i, source: 'confirmed', passed: i < wins,
      status: i < wins ? 'success' : 'failure',
    }))
  }
  const decline = (before: Outcome[], after: Outcome[]) =>
    matchedDecline(outcomeGroups([...before, ...after], 'worker').groups, current)
  const before = turns(prior, 5, 5)
  const after = turns(current, 10, 9)
  expect(decline(before, after)).toBe(true)
  expect(decline(before, turns(current, 11, 10))).toBe(false)
  const pending: Outcome = {...before[4], source:'session', status:'unknown', passed:undefined}
  expect(decline([...before.slice(0, 4), pending], after)).toBe(false)
  expect(decline(before, turns(current, 4, 3))).toBe(false)
  for (const change of [
    {comparison:'experiment'}, {routed:'route'}, {policy:'policy'}, {hash:digest('changed')},
  ]) {
    expect(decline(before.map(row => ({...row, ...change})), after)).toBe(false)
    expect(decline(before, after.map(row => ({...row, ...change})))).toBe(false)
  }
})

test('prior non-default strategy is tested and restored exactly', async () => {
  const prior = { id: 'contract' as const, hash: digest(strategies.contract), evidence: 'test', approvedAt: 'earlier' }
  commitState(root, readState(root, key), [prior])
  const run = await experiment('contract')
  expect(run.validation?.config.strategies).toContain('contract')
  const source = JSON.stringify(run)
  const plan = review(root, key, true, source)
  const applied = approve(root, key, true, source, plan.approval)
  const restored = rollback(root, key, true, rollbackPlan(applied, true).approval)
  expect(restored.stack).toEqual([prior])
  expect(active(restored)).toBe('contract')
})

test('live mode rejects offline, relabeled and modified records without a matching local receipt', async () => {
  const data = await experiment()
  expect(() => review(root, key, false, JSON.stringify(data))).toThrow()
  data.model = 'test-model'
  const source = JSON.stringify(data)
  expect(() => review(root, key, false, source)).toThrow()
  const dir = join(root, 'receipts', key)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, digest(source)), '')
  expect(() => review(root, key, false, source)).toThrow('insufficient')
  expect(() => review(root, key, false, source + ' ')).toThrow()
})

test('changed hashes and missing validation results cannot be approved', async () => {
  const data = await experiment()
  for (const field of ['strategyHash', 'taskHash'] as const) {
    const changed = structuredClone(data)
    changed.validation!.records[0][field] = 'changed'
    expect(() => review(root, key, true, JSON.stringify(changed))).toThrow()
  }
  data.validation!.records.pop()
  expect(() => review(root, key, true, JSON.stringify(data))).toThrow()
})

test('reject stale writes, incompatible plugin text and a concurrent writer', () => {
  const original = readState(root, key)
  const next = commitState(root, original, [])
  expect(() => commitState(root, original, [])).toThrow()
  expect(() => commitState(root, next, [{ id: 'full', hash: 'old', evidence: '', approvedAt: '' }])).toThrow()
  writeFileSync(join(root, key + '.json.lock'), '')
  expect(() => commitState(root, next, [])).toThrow()
  expect(readState(root, key)).toEqual(next)
})

test('every validation repeat is required and bound to the presented task', async () => {
  const run = await experiment('baseline', 3)
  expect(review(root, key, true, JSON.stringify(run))).toMatchObject({ counts: [0, 12], total: 12 })
  const rows = run.validation!.records
  for (const row of rows.filter(row => row.repeat === 3)) row.presentationHash = 'different'
  expect(() => review(root, key, true, JSON.stringify(run))).toThrow()
  rows.pop()
  expect(() => review(root, key, true, JSON.stringify(run))).toThrow()
})

test('library survives rollback, requires explicit reuse and checks scope, provider, goal, cases and revocation', async () => {
  const source = JSON.stringify(await experiment())
  const applied = approve(root,key,true,source,review(root,key,true,source).approval)
  const restored = rollback(root,key,true,rollbackPlan(applied,true).approval)
  const [item] = available(root,restored)
  expect(item.id).toBe('full')
  expect(policyFor(root,restored,item.model)).toBeUndefined()
  expect(available(root,{...restored,key:digest('other')})).toHaveLength(0)
  const chosen = updateLibrary(root,restored,item.evidence,'assign')
  expect(policyFor(root,chosen,item.model,'accuracy')?.id).toBe('full')
  expect(policyFor(root,chosen,item.model,'economy')).toBeUndefined()
  expect(policyFor(root,chosen,modelKey('offline-replay','different'))).toBeUndefined()
  expect(() => updateLibrary(root,restored,item.evidence,'assign')).toThrow()
  const pref: Preferences = { mode:'observe',auto:true,retention:30,outcomes:[{model:item.model,source:'session',at:1,revision:chosen.revision,strategy:'baseline'}] }
  configure(pref,chosen,item.model,'start',undefined,50,root,item.evidence)
  expect(assignment(pref,chosen,'s',item.model,root)).toBeDefined()
  const rows = [{task:'pages',input:37,expected:4}]
  importCases(root,key,rows,importCases(root,key,rows).approval)
  expect(assignment(pref,chosen,'s',item.model,root)).toBeUndefined()
  expect(policyFor(root,chosen,item.model,'accuracy')).toBeUndefined()
  const revoked = updateLibrary(root,chosen,item.evidence,'revoke')
  expect(revoked.policies).toHaveLength(0)
  expect(revoked.library?.[0].revokedAt).toBeDefined()
  expect(() => updateLibrary(root,revoked,item.evidence,'assign')).toThrow()
})

test('active revocation removes the approval from rollback and comparison', async () => {
  const source = JSON.stringify(await experiment())
  const state = approve(root,key,true,source,review(root,key,true,source).approval)
  const [item] = available(root,state)
  const revoked = updateLibrary(root,state,item.evidence,'revoke')
  expect(active(revoked)).toBe('baseline')
  expect(available(root,revoked)).toHaveLength(0)
  expect(alternative(revoked,root,item.model,item.evidence)).toBeUndefined()
  expect(() => rollbackPlan(revoked,true)).toThrow()
})

test('local routing distinguishes a final edit from review, negation and mixed tasks', () => {
  expect(classify('로그인 오류의 원인을 분석하고\n수정해 줘.')).toBe('bugfix')
  expect(classify('Analyze and fix the login bug')).toBe('bugfix')
  expect(classify('오류 수정 방안만 검토해 줘')).toBeUndefined()
  expect(classify('오류 수정하지 말고 문서 작성해 줘')).toBeUndefined()
  expect(classify('Fix login and update README')).toBeUndefined()
  expect(classify('x'.repeat(4001) + ' 오류 수정')).toBeUndefined()
})

import { externalToolEnv } from '../scripts/external-env'
test('external launchers exclude model credentials and session data without changing parent settings',()=>{
  const parent={Path:'tools',DOCKER_HOST:'local',DISPLAY:':1',DEEPSEEK_API_KEY:'dummy',
    OpenAI_Api_Key:'dummy',BREEDER_REQUEST:'private',breeder_open_project:'private'}
  expect(externalToolEnv(parent)).toEqual({Path:'tools',DOCKER_HOST:'local',DISPLAY:':1'})
  expect(parent.DEEPSEEK_API_KEY).toBe('dummy')
  expect(parent.BREEDER_REQUEST).toBe('private')
})
