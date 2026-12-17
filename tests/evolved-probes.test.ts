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
