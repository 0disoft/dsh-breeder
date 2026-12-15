import { test, expect } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { compileDocument, documentFor, strategies, compose } from '../src/strategy'
import { digest, active } from '../src/project-state'
import { migrate } from '../src/migrate'
import { importCases, projectCases } from '../src/observations'
import { checkpoint } from '../scripts/checkpoint'
import { Spending } from '../src/spending'

test('all legacy strategy documents preserve exact approved text; reject conflicts and raw commands', () => {
  const ids = Object.getOwnPropertyNames(strategies).filter(id => !id.startsWith('doc:')) as (keyof typeof strategies)[]
  const legacy = ids.filter(id => !id.startsWith('rule:') || ['adjacent','invalid','preserve'].includes(id.split(':')[3]))
  expect(legacy.length).toBe(1404)
  expect(ids.length).toBe(4860)
  for (const id of ids) expect(compileDocument(documentFor(id))).toBe(strategies[id])
  const base = { id: 'full' as const, instruction: strategies.full, changes: [], parents: [] }
  const step = { phase: 'after-edit', when: 'rounding', action: 'adjacent' }
  expect(compose(base,[step,{ ...step, when: 'input', action: 'invalid' }])?.instruction).toContain('invalid inputs')
  expect(compose(base,[step,step])).toBeUndefined()
  expect(compose(base,[{ ...step, command: 'test' }])).toBeUndefined()
})

test('approved migration preserves source files and refuses repeated import', () => {
  const home = mkdtempSync(join(tmpdir(),'breeder-v1-'))
  try {
    const root = join(home,'v1','projects')
    const key = digest('project')
    const old = join(home,'projects')
    mkdirSync(join(old,'cases'),{ recursive: true })
    const text = JSON.stringify({ key, revision: 3, stack: [{ id: 'full', hash: digest(strategies.full), evidence: 'legacy', approvedAt: 'past' }] })
    writeFileSync(join(old,key+'.json'),text)
    writeFileSync(join(old,'cases',key+'.jsonl'),JSON.stringify({ task:'pages',input:37,expected:4 }))
    const preview = migrate(root,key)
    if (!('approve' in preview)) throw Error('missing preview')
    expect(() => migrate(root,key,'bad')).toThrow()
    const state = migrate(root,key,preview.approve)
    if (!('revision' in state)) throw Error('missing state')
    expect(active(state)).toBe('full')
    expect(projectCases(root,key)[0].checks).toContainEqual([37,4])
    expect(readFileSync(join(old,key+'.json'),'utf8')).toBe(text)
    expect(() => migrate(root,key,preview.approve)).toThrow()
    const rows = [{schema:3 as const,kind:'text',task:'trim',input:' hi ',expected:'hi',grader:'equals@1' as const,split:'holdout' as const}]
    importCases(root,key,rows,importCases(root,key,rows).approval)
    expect(projectCases(root,key)[1].checks).toContainEqual([' hi ','hi'])
    expect(() => importCases(root,key,[{...rows[0],kind:'shell'}])).toThrow()
  } finally { rmSync(home,{recursive:true,force:true}) }
})

test('checkpoint accepts out-of-order completions, rejects duplicates and uncertain resumes', async () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-attempt-'))
  try {
    const open = () => checkpoint(root,{},new Spending({requests:3}),true)
    const cp = open()
    const driver = cp.driver(() => 'timeout')
    const request = (attemptId:string) => ({ attemptId, id:attemptId, strategy:'full' as const, task:'fixture', timeoutMs:10 })
    await driver(request('a'))
    await driver(request('b'))
    const row = (attemptId:string) => ({...request(attemptId), taskHash:'t',strategyHash:'s',repeat:1,attempt:1,elapsedMs:1,host:null,status:'timeout' as const,checks:[],toolCalls:null,usage:null})
    cp.progress(row('b'))
    expect(open).toThrow()
    cp.progress(row('a'))
    expect(() => cp.progress(row('a'))).toThrow()
    const restored = open()
    const replay = restored.driver(() => { throw Error('unexpected call') })
    for (const id of ['a','b']) expect(await replay(request(id))).toEqual({restored:row(id)})
    restored.verify()
  } finally { rmSync(root,{recursive:true,force:true}) }
})
