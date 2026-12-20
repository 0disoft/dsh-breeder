import {screenTools} from '../scripts/policy-comparison'
import {expect,test} from 'bun:test'
import {workspace} from '../scripts/workspace.cjs'
import {spawnSync} from 'node:child_process'
import {measure,qualifies,evolveTools,type Observation} from '../src/tool-evolution'

test('inspection reads only allowed files and accounts for each operation',async()=>{
  const task={files:{'a.txt':'old','b.txt':'untouched'},example:['a.txt','new']}
  const ws=workspace(task.files,task.example)
  const names=Object.keys(task.files)
  for(const bad of [[],[names[0],names[0]],[names[0],'../x'],['__proto__']])
    await expect(ws.inspect(bad)).rejects.toThrow()
  expect(ws.events).toHaveLength(0)
  const result=await ws.inspect(names)
  expect(result.files).toEqual(task.files)
  expect(result.test.pass).toBe(false)
  expect(ws.events.map(e=>e.op)).toEqual(['read','read','test'])
  await ws.act({op:'write',file:'a.txt',source:'new'})
  expect((await ws.inspect(names)).test.pass).toBe(true)
})

test('inspection runs the executable example in the Node sandbox',()=>{
  const run=spawnSync('node',['-e',`
    const {workspace}=require('./scripts/workspace.cjs')
    const assert=require('node:assert/strict')
    const ws=workspace({'solution.ts':'function solve(x:number){return x}'},[2,4])
    ;(async()=>{
      assert.equal((await ws.inspect(['solution.ts'])).test.pass,false)
      await ws.act({op:'write',file:'solution.ts',source:'function solve(x:number){return x*x}'})
      assert.equal((await ws.inspect(['solution.ts'])).test.pass,true)
      console.log('verified')
    })()
  `],{timeout:5000,encoding:'utf8'})
  expect(run.status).toBe(0)
  expect(run.stdout.trim()).toBe('verified')
})

const task:Observation={
  task:'a',passed:true,reproduced:true,verified:true,elapsedMs:200,requests:5,tokens:100,
  events:[{op:'read',file:'a'},{op:'test',pass:false},{op:'write',file:'a'},{op:'test',pass:true}],
  toolMetrics:{elapsedMs:4,tools:[{name:'read',totalMs:4,maxMs:4,calls:1,timed:1,errors:0,incomplete:0,repeated:0}]}
}
const sample=measure(task,['a'])
test('a faster run must keep coverage, verification, latency and token limits',()=>{
  const improved={...sample,requests:4}
  expect(qualifies([sample],[improved],true)).toBe(true)
  expect(qualifies([sample],[improved],false)).toBe(false)
  expect(qualifies([sample],[sample],true)).toBe(false)
  for(const change of [{verified:false},{reproduced:false},{passed:false},{toolMetrics:undefined},
    {events:task.events.slice(1)},{tokens:null},{tokens:101},{elapsedMs:201},{task:'other'}]){
    expect(qualifies([sample],[measure({...task,requests:4,...change},['a'])],true)).toBe(false)
  }
  expect(measure({...task,events:[task.events[0],...task.events,task.events[0]]},['a']).redundantReads).toBe(1)
})

test('second generation inherits the best parent and cannot learn from held-out tasks',async()=>{
  const calls:string[]=[]
  const result=await evolveTools(['train'],['a','b','c','d','e'],true,async(policy,id)=>{
    calls.push(id)
    return {...sample,task:id,requests:5-Number(policy.batch)-Number(policy.genes.length===2)}
  })
  expect(calls.slice(0,5)).toEqual(Array(5).fill('train'))
  expect(calls.slice(5)).not.toContain('train')
  expect(result.finalist.genes).toEqual(['batch','reuse'])
  expect(result.recommended).toBe(true)
  expect(result.control.map(r=>r.task)).toEqual(result.candidate.map(r=>r.task))
  await expect(evolveTools(['a'],['a','b','c','d','e'],true,async()=>sample)).rejects.toThrow()
})

test('batched variants must save round trips and time without skipping work',()=>{
  const faster={...sample,requests:4,elapsedMs:180}
  expect(screenTools([sample],[faster]).faster).toBe(true)
  for (const change of [{complete:false},{elapsedMs:201},{tokens:101},{requests:5},{task:'other'}]) {
    expect(screenTools([sample],[{...faster,...change}]).eligible).toBe(false)
  }
  expect(screenTools([{...sample,complete:false}],[sample])).toMatchObject({eligible:true,faster:false})
})
