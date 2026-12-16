import {expect,test} from 'bun:test'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recovery} from '../scripts/recovery'
import {Spending} from '../src/spending'
import {projects} from '../src/code-tasks'

test('checkpoint replay separates roles, preserves repeated answers and restores independent budgets',async()=>{
  const root=mkdtempSync(join(tmpdir(),'breeder-replay-'))
  try {
    const path=join(root,'run.resume')
    const task=projects[0]
    const record=recovery(path,'plan')
    const meter=()=>new Spending({requests:2,inputPrice:2,outputPrice:5})
    let calls=0
    const solve=async()=>{
      calls++
      return {files:{'answer.txt':String(calls)},usage:{inputTokens:10*calls,outputTokens:calls}}
    }
    const worker=record('worker',solve,meter())
    const reviewer=record('reviewer',solve,meter())
    await worker(task,'same',0)
    await reviewer(task,'same',0)
    await worker(task,'same',0)
    expect(calls).toBe(3)
    expect(()=>recovery(path,'changed')).toThrow('Changed plan')

    const replay=recovery(path,'plan')
    const workSpend=meter()
    const reviewSpend=meter()
    const replayWork=replay('worker',solve,workSpend)
    const replayReview=replay('reviewer',solve,reviewSpend)
    expect(await replayReview(task,'same',0)).toMatchObject({cached:true,files:{'answer.txt':'2'}})
    expect(await replayWork(task,'same',0)).toMatchObject({cached:true,files:{'answer.txt':'1'}})
    expect(await replayWork(task,'same',0)).toMatchObject({cached:true,files:{'answer.txt':'3'}})
    expect(calls).toBe(3)
    expect(workSpend.requests).toBe(2)
    expect(workSpend.tokens).toBe(44)
    expect(workSpend.cost).toBeCloseTo(100/1e6,12)
    expect(reviewSpend.requests).toBe(1)
    expect(reviewSpend.tokens).toBe(22)
    expect(reviewSpend.cost).toBeCloseTo(50/1e6,12)
    expect(()=>workSpend.reserve(1,1)).toThrow('limit reached')
    expect(()=>reviewSpend.reserve(1,1)).not.toThrow()
  } finally {rmSync(root,{recursive:true,force:true})}
})
