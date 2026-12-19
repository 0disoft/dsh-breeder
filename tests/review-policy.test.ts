import {test,expect} from 'bun:test'
import {freezePolicy,runPolicy,selectGate,policies} from '../scripts/hard-adaptive'
import {diagnose} from '../scripts/hard-service'
import {holdout} from '../src/hard-suite'
import {cachedGrade} from '../src/workflow-run'
import {batchGrade} from './batch-grade'

const task=holdout[0]
const grade=cachedGrade(async(files,inputs)=>batchGrade([{files,inputs}])[0])
const metrics={passed:true,tokens:12,cost:0}
const selection=selectGate([{id:task.id,base:metrics,full:metrics,flagged:false,signals:{failed:false,length:3,branches:1}}])
const usage={inputTokens:10,outputTokens:2}

test('frozen public policy skips clean drafts and never consults private results to route',async()=>{
  const pack=freezePolicy('evidence',selection,{},'fixture')
  let calls=0
  const row=await runPolicy({...task,checks:[[task.example[0],'wrong']]},0,async()=>{
    calls++
    return {files:task.answer,usage}
  },grade,pack)
  expect(row.selected).toBe(false)
  expect(row.passed).toBe(false)
  expect(row.tokens).toBe(12)
  expect(calls).toBe(1)
  pack.policy.model='changed'
  await expect(runPolicy(task,0,async()=>{throw Error('unexpected')},grade,pack)).rejects.toThrow('Changed review policy')
},15000)

test('failed draft runs one review and only repairs when failure persists',async()=>{
  for(const fixAt of [2,3]){
    let calls=0
    const row=await runPolicy(task,0,async()=>{
      calls++
      return {files:calls===1?task.files:calls===fixAt?task.answer:{},usage}
    },grade,freezePolicy('evidence',selection,{},'fixture'))
    expect(row.selected).toBe(true)
    expect(row.passed).toBe(true)
    expect(row.repaired).toBe(fixAt===3)
    expect(calls).toBe(fixAt)
    expect(row.tokens).toBe(12*fixAt)
  }
},15000)

test('all five modes bind approval and allow one to three calls per holdout',async()=>{
  const config={requests:530,cost:1,model:'deepseek-flash'}
  const signatures=new Set()
  for(const mode of policies){
    const preview=await diagnose('.','project','adaptive',config,undefined,false,undefined,undefined,mode)
    expect(preview.plan?.execution.budget.range).toEqual({minimum:234,maximum:530})
    signatures.add(preview.signature)
  }
  expect(signatures.size).toBe(5)
  await expect(diagnose('.','project','adaptive',{...config,requests:233},undefined,false,undefined,undefined,'quality')).rejects.toThrow('234')
})

import {pair} from '../scripts/hard-adaptive'
import {prepareProbes} from '../src/evolved-probes'

test('comparison and selected execution both repair a failure visible only to evolved probes',async()=>{
  const pool={numeric:[[9,9,9]]}
  const checks=await prepareProbes(task,pool,grade)
  expect(checks).toHaveLength(1)
  const draft={...task.answer,'solution.js':task.answer['solution.js'].replace('let b=null','if(JSON.stringify(x)==="[9,9,9]")return [];let b=null')}
  function solver(){
    let calls=0
    return async()=>({files:++calls===1?draft:calls===2?{}:task.answer,usage})
  }
  const pack=freezePolicy('evidence',selection,pool,'fixture')
  const comparison=await pair(task,0,solver(),grade,checks,pack.policy.gate)
  const live=await runPolicy(task,0,solver(),grade,pack)
  expect(live.reasons).toEqual(['evolved'])
  expect(live.repaired).toBe(true)
  expect(live.tokens).toBe(36)
  expect(comparison.comparison.single).toMatchObject({calls:1,tokens:12})
  expect(comparison.comparison.full).toMatchObject({calls:3,tokens:36})
  expect(comparison.comparison.conditional).toEqual(comparison.comparison.full)
  expect(comparison.decision).toEqual(live.decision)
  expect(comparison.checksHash).toBe(live.checksHash)
  expect(comparison.full).toEqual({passed:live.passed,tokens:live.tokens,cost:live.cost})
  expect(comparison.base).toEqual(live.base)
},15000)
