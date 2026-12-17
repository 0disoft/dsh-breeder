import {test,expect} from 'bun:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recovery} from '../scripts/recovery'
import {shareFirstDraft} from '../scripts/competition'
import {Spending} from '../src/spending'
import {TrialBudget,budgets,ReservationDenied} from '../src/trial-budget'
import {projects} from '../src/code-tasks'

const task=projects[0]
const usage={inputTokens:20,outputTokens:5}
const model={provider:'deepseek' as const,model:'fixture',inputPrice:1,outputPrice:2}

test('restore capped trial usage before any new call, isolated by arm and repeat',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'breeder-budget-'))
  try {
    const path=join(dir,'run.resume')
    let calls=0
    const connect=(spend:Spending)=>recovery(path,'plan')('worker',async()=>{
      const settle=budgets.getStore()?.reserve(20,5,model)
      calls++
      settle?.(20,5)
      return {files:task.answer,usage,usd:0.00003}
    },spend)
    const first=new TrialBudget({calls:1},'A0')
    first.start-=100
    const solve=connect(new Spending({requests:4}))
    await budgets.run(first,()=>solve(task,'',0))
    await expect(budgets.run(first,()=>solve(task,'review',1))).rejects.toBeInstanceOf(ReservationDenied)
    const spend=new Spending({requests:4,inputPrice:1,outputPrice:2})
    const replay=connect(spend)
    expect(spend.tokens).toBe(25)
    const budget=new TrialBudget({calls:1},'A0')
    expect((await budgets.run(budget,()=>replay(task,'',0))).cached).toBeTrue()
    expect(budget.calls).toBe(1)
    expect(budget.tokens).toBe(25)
    expect(budget.usd).toBeCloseTo(0.00003,8)
    expect(performance.now()-budget.start).toBeGreaterThanOrEqual(100)
    expect(spend.requests).toBe(1)
    await expect(budgets.run(budget,()=>replay(task,'review',1))).rejects.toBeInstanceOf(ReservationDenied)
    for(const scope of ['A1','B0']) await budgets.run(new TrialBudget({calls:1},scope),()=>replay(task,'',0))
    expect(calls).toBe(3)
  } finally {rmSync(dir,{recursive:true,force:true})}
})

test('reuse only matching first drafts and count independent usage',async()=>{
  let calls=0
  const {discoverySolve,shared}=shareFirstDraft(async()=>{
    calls++
    return {files:task.answer,usage,usd:0.00003}
  })
  await discoverySolve(task,'',0)
  expect((await discoverySolve(task,'',0)).cached).toBeTrue()
  await discoverySolve(task,'different',0)
  await discoverySolve(task,'',1)
  await discoverySolve(task,'',0,true)
  expect(calls).toBe(4)
  expect(shared).toEqual({calls:1,tokens:25,usd:0.00003})
})
