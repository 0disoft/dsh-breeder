import {test,expect} from 'bun:test'
import {extendPool,prepareProbes,probeFailure} from '../src/evolved-probes'
import {adaptiveDiscovery,holdout} from '../src/hard-suite'
import {batchGrade} from './batch-grade'
import type {Grade} from '../src/workflow-run'

const grade:Grade=async(files,inputs)=>batchGrade([{files,inputs}])[0]

test('validated inputs accumulate across generations without accepting malformed cases',()=>{
  const first=extendPool({}, {numeric:[[7],[-10],['1']],text:['😀','',false],graph:[[[0,3]],[[0,4]]],events:[[5],[-4]]})
  const second=extendPool(first,{numeric:[[7],[3],[4],[8]],text:['😀','xyz']})
  expect(first).toEqual({numeric:[[7]],text:['😀'],graph:[[[0,3]]],events:[[-4]]})
  expect(second.numeric).toEqual([[7],[3],[4]])
  expect(second.text).toEqual(['😀','xyz'])
  expect(extendPool(first,null)).toEqual(first)
})

test('generated checks use isolated references and exclude example and private inputs',async()=>{
  const task=holdout[0]
  const checks=await prepareProbes(task,{numeric:[task.example[0],task.checks[1][0],[7,-5,3]]},grade)
  expect(checks).toHaveLength(1)
  expect(checks[0].input).toEqual([7,-5,3])
  expect(await probeFailure(task.answer,checks,grade)).toBeFalse()
  expect(await probeFailure(task.files,checks,grade)).toBeTrue()
  expect(await prepareProbes(adaptiveDiscovery[0],{numeric:[[7]]},grade)).toEqual([])
  expect(await prepareProbes(task,{numeric:[[7]]},async()=>[{kind:'invalid'}])).toEqual([])
  await expect(probeFailure(task.files,checks,async()=>[])).rejects.toThrow('Incomplete')
})

import {combinePools,selectProbes,plateau} from '../src/probe-selection'

test('selection preserves older coverage and compares recent checks on an unseen repeat',()=>{
  const recent={numeric:[[2],[3],[4],[5],[6],[7]]}
  const pool=combinePools({numeric:[[1],[2]]},recent)
  expect(pool.numeric).toHaveLength(7)
  const row=(repeat:number,failures:number[],passed=false)=>({
    id:'ring-gain',repeat,reasons:['evolved'],base:{passed,tokens:10},full:{passed:true,tokens:40},
    probes:[1,2,3,4,5,6,7].map(n=>({input:[n],failed:failures.includes(n)}))
  })
  const train=[row(0,[1,2]),row(1,[2,3],true)]
  const result=selectProbes(pool,[...train,row(2,[1])],recent)
  expect(result.pool.numeric).toContainEqual([1])
  expect(result.pool.numeric).not.toContainEqual([2])
  expect(result.pool.numeric).not.toContainEqual([3])
  expect(result.validation).toMatchObject({hits:1,unique:1,extraTokens:30})
  expect(result.recent.hits).toBe(0)
  expect(selectProbes(pool,[...train,row(2,[3])],recent).pool).toEqual(result.pool)
  expect(selectProbes(pool,[row(0,[1,2])],recent).decisions.some(d=>d.reason==='overlap')).toBe(true)
  expect(selectProbes(pool,[],recent).pool.numeric).toHaveLength(6)
})

test('stop only after two stagnant generations and restart patience on either improvement',()=>{
  const a={unique:0,hits:1,falseAlarms:0,extraTokens:20}
  expect(plateau([a,a])).toBe(false)
  expect(plateau([a,a,a])).toBe(true)
  expect(plateau([a,a,{...a,unique:1},a])).toBe(false)
  expect(plateau([a,a,{...a,hits:2}])).toBe(false)
})
