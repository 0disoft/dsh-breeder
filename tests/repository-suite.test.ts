import {test,expect} from 'bun:test'
import {verifyRepository,repositorySummary} from '../scripts/repository-suite'
import type {Grade} from '../src/workflow-run'
import type {Task} from '../src/workflow'

const sample:Task={
  id:'sample',prompt:'Fix the edge case',example:[1,2],publicProbes:[[2,3]],
  checks:[[3,4],[0,0,'preserves@1']],
  files:{'solution.ts':'before'},answer:{'solution.ts':'after'},
}

const grade:Grade=async(files,inputs)=>inputs.map(input=>({
  kind:'value',value:files['solution.ts']==='after' && input!==0 ? Number(input)+1 : input,
}))

test('repository references must reproduce, pass the private checks and preserve prior behavior',async()=>{
  await verifyRepository([sample],grade)
  await expect(verifyRepository([{...sample,files:sample.answer}],grade)).rejects.toThrow('Unverified')
  await expect(verifyRepository([{...sample,checks:[[3,9]]}],grade)).rejects.toThrow('Unverified')
  await expect(verifyRepository([{...sample,checks:[[3,4,'preserves@1']]}],grade)).rejects.toThrow('Unverified')
  await expect(verifyRepository([sample],async()=>[])).rejects.toThrow('Unverified')
  await expect(verifyRepository([sample],async(files,inputs)=>files===sample.files?
    inputs.map(()=>({kind:'invalid'})):grade(files,inputs))).rejects.toThrow('Unverified')
})

test('duplicate sources and public inputs in private checks are rejected',async()=>{
  await expect(verifyRepository([sample,{...sample,id:'renamed'}],grade)).rejects.toThrow('Duplicate')
  for(const input of [1,2]){
    await expect(verifyRepository([{...sample,checks:[[input,input+1]]}],grade)).rejects.toThrow('Overlapping')
  }
})

test('paired summaries require two distinct runs for each mode and task',()=>{
  const tasks=[sample,{...sample,id:'other'}]
  const rows=tasks.flatMap(({id})=>['direct','single','pair','adaptive'].flatMap(mode=>
    [0,1].map(repeat=>({task:id,repeat,design:{mode},
      complete:repeat===0 || (id==='sample'?mode==='direct':mode==='adaptive')}))))
  expect(repositorySummary(tasks,rows)[3]).toEqual({
    mode:'adaptive',passedBoth:1,total:2,regressed:['sample'],gained:['other'],
  })
  expect(()=>repositorySummary(tasks,rows.slice(1))).toThrow('Incomplete')
  expect(()=>repositorySummary(tasks,[rows[1],...rows.slice(1)])).toThrow('duplicate')
})
