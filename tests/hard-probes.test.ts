import {test,expect} from 'bun:test'
import {inspectDraft} from '../src/hard-probes'
import {holdout,screen,discovery} from '../src/hard-suite'
import {score,detection} from '../scripts/hard-adaptive'
import {execFileSync} from 'node:child_process'
import type {Grade} from '../src/workflow-run'

const grade:Grade=async (files,inputs)=>JSON.parse(execFileSync('node',['scripts/isolate.cjs'],{
  encoding:'utf8',timeout:4000,input:JSON.stringify({files,inputs,detailed:true})
}))

test('public contracts accept all Hard v1 references without access to private checks',async()=>{
  for(const {id,prompt,files,example,answer} of [...discovery,...screen,...holdout]){
    const result=await inspectDraft({id,prompt,files,example},answer,grade)
    expect(result.reasons).toEqual([])
  }
},20000)

test('public example alone cannot mask broken boundaries, helper or output type',async()=>{
  const task=holdout[0]
  const files={...task.answer,'rule.js':task.files['rule.js'],
    'solution.js':'function solve(x){if(x===null)return null;if(x.probe)return rule(x.probe);if(!x.length)return [];if(x.length===1)throw Error();if(x.length===4)return 1;return [9,2,2]}'}
  const result=await inspectDraft(task,files,grade)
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
