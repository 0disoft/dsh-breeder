import {test,expect} from 'bun:test'
import {diagnose} from '../scripts/hard-service'
import {recovery,trialScope} from '../scripts/recovery'
import {Spending} from '../src/spending'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const config={model:'deepseek-flash',requests:1000,cost:1,checkpoint:true}
test('adaptive generations bind the approval and shared request range',async()=>{
  const preview=(n:number)=>diagnose('.','project','adaptive',config,undefined,false,undefined,undefined,'quality',undefined,n)
  const two=await preview(2)
  const six=await preview(6)
  expect(two.plan?.execution.budget.range).toEqual({minimum:234,maximum:530})
  expect(six.plan?.execution.budget.range).toEqual({minimum:430,maximum:822})
  expect(two.signature).not.toBe(six.signature)
  for(const n of [1,2.5,7]) await expect(preview(n)).rejects.toThrow('2~6')
})

test('adaptive recovery restores shared usage and preserves repeated draft identity across reordered jobs',async()=>{
  const root=mkdtempSync(join(tmpdir(),'adaptive-'))
  try{
    const path=join(root,'run.adaptive')
    const task={prompt:'same',files:{},example:[null,null] as [null,null]}
    let calls=0
    function start(){
      const spending=new Spending({requests:4})
      const restore=recovery(path,'plan')
      const connect=(role:string)=>restore(role,async()=>{
        const usage={inputTokens:5,outputTokens:1}
        spending.reserve(5,1)(usage)
        return {files:{'a.js':String(++calls)},usage}
      },spending)
      const worker=connect('worker'),propose=connect('probes')
      return {spending,probe:()=>propose(task,'',0),run:(i:number)=>trialScope.run('search/task/'+i,()=>worker(task,'',0))}
    }
    const first=start()
    await first.probe()
    await first.run(0)
    await first.run(1)
    expect(()=>recovery(path,'changed')).toThrow('Changed plan')
    const second=start()
    expect(second.spending.tokens).toBe(18)
    expect((await second.run(1)).files['a.js']).toBe('3')
    expect((await second.run(0)).files['a.js']).toBe('2')
    expect((await second.probe()).cached).toBe(true)
    expect(calls).toBe(3)
    await second.run(2)
    expect(second.spending.requests).toBe(4)
    expect(second.spending.tokens).toBe(24)
  }finally{rmSync(root,{recursive:true})}
})
