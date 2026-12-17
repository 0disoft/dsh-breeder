import {batchGrade} from './batch-grade'
import {test,expect} from 'bun:test'
import {inspectDraft} from '../src/hard-probes'
import {holdout,adaptiveScreen as screen,adaptiveDiscovery as discovery} from '../src/hard-suite'
import {score,detection} from '../scripts/hard-adaptive'
import {execFileSync} from 'node:child_process'
import {trial,branches,type Grade} from '../src/workflow-run'

const grade:Grade=async (files,inputs)=>JSON.parse(execFileSync('node',['scripts/isolate.cjs'],{
  encoding:'utf8',timeout:4000,input:JSON.stringify({files,inputs,detailed:true})
}))

test('public contracts accept all Hard v1 references without access to private checks',async()=>{
  const batch:Parameters<typeof batchGrade>[0]=[]
  const pending=[...discovery,...screen,...holdout].map(({id,prompt,files,example,answer})=>
    inspectDraft({id,prompt,files,example},answer,(files,inputs)=>{
      const index=batch.push({files,inputs})-1
      return Promise.resolve().then(()=>results[index])
    }))
  const results=batchGrade(batch)
  for(const result of await Promise.all(pending)) expect(result.reasons).toEqual([])
},20000)

test('public example alone cannot mask broken boundaries, helper or output type',async()=>{
  const task=holdout[0]
  const files={...task.answer,'rule.js':task.files['rule.js'],
    'solution.js':'function solve(x){if(x===null)return null;if(x.probe)return rule(x.probe);if(!x.length)return [];if(x.length===1)throw Error();if(x.length===4)return 1;return [9,2,2]}'}
  const result=await inspectDraft(task,files,grade)
  const translated=await inspectDraft({...task,prompt:'설명이 변경된 과제'},files,grade)
  expect(translated.reasons).toEqual(result.reasons)
  expect(result.publicFailed).toBe(false)
  expect(result.reasons.sort()).toEqual(['boundary','file','format','helper','throw'])
  await expect(inspectDraft(task,files,async()=>[])).rejects.toThrow('Incomplete')
})

test('evidence routing reports missed, recovered and damaged answers separately',()=>{
  const row={id:'x',repeat:0,signals:{failed:false,length:3,branches:1},selected:false,
    flagged:true,reasons:['helper'],base:{tokens:2,cost:0,passed:false},full:{tokens:5,cost:0,passed:true}}
  const rows=[row,{...row,flagged:false},{...row,base:{...row.base,passed:true},full:{...row.full,passed:false}}]
  expect(detection(rows,'flagged')).toEqual({missed:1,detected:1,unnecessary:1,recovered:1,damaged:1})
  expect(score(rows,'evidence')).toEqual({gate:'evidence',passed:1,reviews:2,tokens:12,cost:0})
})

test('merge a single repaired file and retain the previous solution and usage',async()=>{
  const task=holdout[0]
  const draft={...task.answer,'rule.js':task.files['rule.js']}
  const result=await trial(branches([''],true),task,async()=>({files:draft}),grade,undefined,true,
    async (input,instruction,index,partial)=>{
      expect(partial).toBe(true)
      expect(instruction).toContain('rule.js')
      return {files:{'rule.js':task.answer['rule.js']},usage:{inputTokens:20,outputTokens:3}}
    },true)
  expect(result.artifact).toEqual(task.answer)
  expect(result.passed).toBe(true)
  expect(result.steps[1].usage?.outputTokens).toBe(3)
  expect(result.diagnostics.partialReview).toBe(1)
})

test('restore a draft if the example passes but a boundary breaks',async()=>{
  const task=holdout[0]
  const code=task.answer['solution.js'].replace('function solve(x){','function solve(x){if(Array.isArray(x)&&!x.length)return [];')
  const result=await trial(branches([''],true),task,async()=>({files:task.answer}),grade,undefined,true,
    async()=>({files:{'solution.js':code},usd:0.01}),true)
  expect(result.diagnostics.damaged).toBe(1)
  expect(result.artifact).toEqual(task.answer)
  expect(result.steps[1].usd).toBe(0.01)
})

test('reject unknown patch names and require complete first drafts',async()=>{
  const task=holdout[0]
  const flow=branches([''],true)
  const bad=async()=>({files:{'extra.js':'x'}})
  await expect(trial(flow,task,bad,grade)).rejects.toThrow('Invalid files')
  const result=await trial(flow,task,async()=>({files:task.answer}),grade,undefined,true,bad,true)
  expect(result.diagnostics.invalidPatch).toBe(1)
  expect(result.artifact).toEqual(task.answer)
})

test('adaptive partitions are disjoint and new references pass while starters fail',()=>{
  const tasks=[...discovery,...screen,...holdout]
  expect(new Set(tasks.map(t=>t.id)).size).toBe(42)
  expect(new Set(tasks.map(t=>t.prompt)).size).toBe(42)
  const added=[...discovery.slice(4),...screen.slice(1)]
  const results=batchGrade(added.flatMap(t=>[t.answer,t.files].map(files=>({files,inputs:[t.example,...t.checks].map(c=>c[0])}))))
  for(const [i,t] of added.entries()){
    const expected=[t.example,...t.checks].map(c=>({kind:'value' as const,value:c[1]}))
    expect(results[i*2]).toEqual(expected)
    expect(results[i*2+1]).not.toEqual(expected)
  }
})
