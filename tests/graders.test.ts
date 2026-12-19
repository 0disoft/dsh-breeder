import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matches, validateGrader, type Grader } from '../src/graders'
import { importCases, projectCases, type Case } from '../src/observations'
import { deepSeek } from '../src/deepseek'

test('versioned checks compare typed outputs, bounds and required keys', () => {
  const cases: [Grader, unknown, unknown, unknown][] = [
    ['equals@1', {a:1}, {a:1}, {a:'1'}], ['preserves@1', 3, 3, '3'],
    ['contains@1', 'abc', 'abcd', 'ab'], ['notContains@1', 'abc', 'ab', 'abc'],
    ['range@1', [1,8], 8, NaN], ['approximate@1', [10,0.5], 9.5, 10.51],
    ['jsonSchema@1', {active:'boolean'}, {active:true,name:'A'}, {active:1}],
  ]
  for (const [grader, expected, pass, fail] of cases) {
    expect(validateGrader(grader, expected, {})).toBe(true)
    expect(matches([0,expected,grader], {kind:'value', value:pass}, [])).toBe(true)
    expect(matches([0,expected,grader], {kind:'value', value:fail}, [])).toBe(false)
    expect(matches([0,expected,grader], {kind:'invalid'}, [])).toBe(false)
  }
  expect(validateGrader('approximate@1', [1,-1], {})).toBe(false)
  expect(validateGrader('range@1', [8,1], {})).toBe(false)
  expect(validateGrader('jsonSchema@1', {a:'any'}, {})).toBe(false)
})

test('scope checks write history, call limits count reads and tests', () => {
  const events = [{op:'read', file:'config.ts'}, {op:'write', file:'solution.ts'}, {op:'test'}]
  const unused = {kind:'invalid'} as const
  expect(matches([null,['solution.ts'],'fileScope@1'],unused,events)).toBe(true)
  expect(matches([null,['config.ts'],'fileScope@1'],unused,events)).toBe(false)
  expect(matches([null,3,'maxToolCalls@1'],unused,events)).toBe(true)
  expect(matches([null,2,'maxToolCalls@1'],unused,events)).toBe(false)
  expect(validateGrader('fileScope@1', ['other.ts'], {})).toBe(false)
  expect(validateGrader('maxToolCalls@1', 9, {})).toBe(false)
})

test('only a solve exception passes throws, not initialization, syntax, timeout or a string', () => {
  function run(source: string) {
    const result = spawnSync('node', ['scripts/isolate.cjs'], { timeout: 4000, encoding: 'utf8',
      input: JSON.stringify({ files: { 'solution.ts': source }, inputs: [1,2,3,4], detailed:true }) })
    expect(result.status).toBe(0)
    return JSON.parse(result.stdout)
  }
  const values = run('function solve(x){if(x===1)throw Error(); if(x===2)while(true){}; if(x===3)return "throw";return {x}}')
  expect(values).toEqual([{kind:'throw'}, {kind:'invalid'}, {kind:'value', value:'throw'}, {kind:'value',value:{x:4}}])
  expect(matches([1,true,'throws@1'],values[0],[])).toBe(true)
  for (const result of [values[1], values[2], run('function solve(')[0], run('throw Error(); function solve(){}')[0]]) {
    expect(matches([1,true,'throws@1'],result,[])).toBe(false)
  }
})

test('case import rejects conflicting exact and preservation checks without dropping matching checks', () => {
  const root = mkdtempSync(join(tmpdir(), 'breeder-exact-'))
  try {
    const preserve: Case = { schema:3, split:'holdout', kind:'repair', task:'pages',
      grader:'preserves@1', input:13, expected:1 }
    expect(() => importCases(root, 'p', [preserve])).toThrow('Conflicting expectation for pages')
    expect(() => importCases(root, 'p', [{...preserve, input:25, expected:2}])).toThrow('Conflicting')
    const saved = {...preserve, input:36, expected:3}
    const conflict = {task:'pages', input:36, expected:4}
    for (const rows of [[saved, conflict], [conflict, saved]]) {
      expect(() => importCases(root, 'p', rows)).toThrow('Conflicting')
    }
    expect(projectCases(root, 'p')).toEqual([])
    importCases(root, 'p', [saved], importCases(root, 'p', [saved]).approval)
    expect(() => importCases(root, 'p', [conflict])).toThrow('Conflicting')
    const matching = {...conflict, expected:3}
    importCases(root, 'p', [matching], importCases(root, 'p', [matching]).approval)
    expect(projectCases(root, 'p')[0].checks.filter(([input]) => input === 36))
      .toEqual([[36,3,'preserves@1'],[36,3]])
  } finally { rmSync(root, {recursive:true}) }
})

test('case approval keeps distinct graders and rejects conflicting expectations and bad policies', () => {
  const root = mkdtempSync(join(tmpdir(),'breeder-graders-'))
  try {
    const row: Case = {schema:3, split:'holdout', kind:'project', task:'docs-usage', grader:'contains@1', input:2, expected:'tool'}
    const rows: Case[] = [row, {...row, grader:'notContains@1', expected:'deprecated'},
      {...row, kind:'policy', grader:'maxToolCalls@1', input:null, expected:6}]
    const preview = importCases(root,'sample',rows)
    expect(projectCases(root,'sample')).toEqual([])
    expect(importCases(root,'sample',rows,preview.approval).added).toBe(3)
    expect(projectCases(root,'sample')[0].checks.slice(-3)).toEqual(rows.map(r => [r.input,r.expected,r.grader]))
    expect(importCases(root,'sample',rows).added).toBe(0)
    expect(() => importCases(root,'sample',[{...row,expected:'wrong'}])).toThrow('Conflicting')
    expect(() => importCases(root,'sample',[{...rows[2],input:0}])).toThrow('Invalid')
  } finally { rmSync(root,{recursive:true}) }
})

test('draft provider receives only public prompt, grader and note, rejects extra response fields', async () => {
  let content = '{"input":-2,"expected":true}'
  const send = (async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    expect(JSON.parse(body.messages[1].content)).toEqual({prompt:'Reject negatives',grader:'throws@1',note:'negative'})
    return Response.json({ model:'deepseek-v4.1-flash-1214', choices:[{message:{content}}] })
  }) as unknown as typeof fetch
  const client = deepSeek('deepseek-v4.1-flash-1214','fixture',1000,send)
  const draft = () => client.draft('Reject negatives','throws@1','negative')
  expect(await draft()).toEqual({input:-2,expected:true})
  content = '{"input":-2,"expected":true,"approval":"bad"}'
  await expect(draft()).rejects.toThrow()
})
