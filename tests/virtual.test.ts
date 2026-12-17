import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importCases, projectCases } from '../src/observations'
import { validationPlan } from '../src/project-validation'
import { sessionTask, virtualTask, type Virtual } from '../src/virtual'
import { classify, selection } from '../src/turns'
import { projectKey } from '../src/project-state'
import { trend, type Preferences } from '../src/management'
import { catalog } from '../scripts/catalog'
import { quick } from '../scripts/evaluators'
import { Spending } from '../src/spending'

export const docs:Virtual = {schema:4,task:'manual',family:'guide',split:'holdout',prompt:'Replace old with new',
  files:{'guide.md':'old'},answer:{'guide.md':'new'},example:['guide.md','new'],checks:[['guide.md','old','notContains@1']]}

test('local grading returns all 25 results for a long multibyte document', async () => {
  const text = '가'.repeat(3000)
  const checks = Array.from({length:12}, (_, i): Virtual['checks'][number] =>
    ['guide.md', '가'.repeat(i + 1), 'contains@1'])
  const task: Virtual = {...docs, files:{'guide.md':text}, example:['guide.md',text], publicProbes:checks, checks}
  expect((await quick(task)).passed).toBe(true)
  task.checks = [...checks.slice(0,11), ['guide.md','나','contains@1']]
  expect((await quick(task)).passed).toBe(false)
}, 15000)

test('private partitions, legacy holdout and unsafe file rejection', () => {
  const root = mkdtempSync(join(tmpdir(),'virtual-'))
  try {
    const discovery:Virtual = {...docs,split:'discovery'}
    const screen:Virtual = {...docs,task:'double',family:'math',split:'screen',prompt:'Double x',
      files:{'a.js':'function solve(x){return x}'},answer:{'a.js':'function solve(x){return x*2}'},example:[2,4],checks:[[3,6]]}
    const rows = [discovery,screen,{task:'pages',input:37,expected:4}]
    importCases(root,'test',rows,importCases(root,'test',rows).approval)
    expect(projectCases(root,'test').map(t=>t.id)).toEqual(['pages'])
    const plan = validationPlan(root,'test')!
    expect(plan.spec.focus).toEqual(['double','pages'])
    expect(plan.discovery.map(t=>t.id)).toEqual(['manual'])
    expect(JSON.stringify(plan.spec)).not.toContain('guide.md')
    expect(() => importCases(root,'test',[{...docs,task:'copy',family:'other'}])).toThrow()
    expect(() => virtualTask({...docs,files:{'../x.md':'old'},answer:{'../x.md':'new'}})).toThrow()
    expect(() => virtualTask({...docs,files:{'x.sh':'old'},answer:{'x.sh':'new'}})).toThrow()
    expect(classify('입력 검증 오류 수정해줘')).toBe('bugfix:validation')
    expect(classify('입력 검증 호환성 오류 수정해줘')).toBe('bugfix')
    expect(selection(root,root,'bugfix:validation','m').key).toBe(projectKey(root))
  } finally { rmSync(root,{recursive:true,force:true}) }
})

test('investment excludes demo and partial usage cannot produce comparable averages', () => {
  const root = mkdtempSync(join(tmpdir(),'investment-'))
  const db = catalog(root)
  try {
    const spend = new Spending({requests:2,inputPrice:1,outputPrice:2})
    spend.reserve(100,100)({inputTokens:50,outputTokens:25})
    db.add('demo','key',true,spend)
    db.add('paid','key',false,spend)
    db.add('unknown','key',false)
    expect(db.investment('key')).toMatchObject({runs:2,priced:1})
    expect(db.investment('key').usd).toBeCloseTo(0.0001,8)
    const pref:Preferences = {mode:'observe',retention:30,outcomes:[]}
    const state = {key:'key',revision:0,stack:[]}
    for (let i=0;i<5;i++) pref.outcomes.push({source:'session',reason:'completed',model:'m',strategy:'baseline',at:i,revision:0,
      tokens:30,inputTokens:20,outputTokens:10,durationMs:500})
    expect(trend(pref,state,'m').current.usage).toEqual({count:5,input:20,output:10,ms:500})
    delete pref.outcomes[0].inputTokens
    expect(trend(pref,state,'m').current.usage).toBeNull()
  } finally { db.close(); rmSync(root,{recursive:true,force:true}) }
})

test('incoming exact checks cannot disagree on the same document',()=>{
  const root=mkdtempSync(join(tmpdir(),'exact-'))
  try {
    const conflict:Virtual={...docs,checks:[['guide.md','old','equals@1']]}
    expect(()=>importCases(root,'test',[conflict])).toThrow('Conflicting expectation')
    expect(()=>sessionTask(conflict)).toThrow('Conflicting expectation')
    expect(()=>sessionTask({...docs,checks:[['guide.md','old','preserves@1']]})).toThrow()
    expect(sessionTask({...docs,checks:[...docs.checks,['guide.md','new']]}).id).toBe('manual')
  } finally {rmSync(root,{recursive:true,force:true})}
})

test('permutation grading requires an array of finite numbers at submission',()=>{
  const root=mkdtempSync(join(tmpdir(),'permutation-'))
  try {
    const task:Virtual={...docs,files:{'sort.js':'function solve(x){return x}'},
      answer:{'sort.js':'function solve(x){return x.sort((a,b)=>a-b)}'},example:[[1],[1]],
      checks:[[[2,1,1],true,'sortedPermutation@1']]}
    expect(importCases(root,'test',[task]).added).toBe(1)
    for(const input of [1,[1,'2'],[Infinity]]) {
      const invalid:Virtual={...task,checks:[[input,true,'sortedPermutation@1']]}
      expect(()=>sessionTask(invalid)).toThrow('Expected numeric array')
      expect(()=>importCases(root,'test',[invalid])).toThrow('Expected numeric array')
    }
    expect(()=>importCases(root,'test',[{schema:3,split:'holdout',task:'pages',kind:'repair',
      input:1,expected:true,grader:'sortedPermutation@1'}])).toThrow()
  } finally {rmSync(root,{recursive:true,force:true})}
})

test('session verification requires numeric schema 4 for JSON input',()=>{
  for(const schema of [3,'4',null,5]) {
    const input=JSON.parse(JSON.stringify({...docs,schema}))
    expect(()=>sessionTask(input)).toThrow('Invalid virtual project')
    delete input.answer
    expect(()=>sessionTask(input)).toThrow('Invalid virtual project')
  }
  expect(sessionTask(docs).id).toBe('manual')
})
