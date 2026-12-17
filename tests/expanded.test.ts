import {batchGrade} from './batch-grade'
import {test,expect} from 'bun:test'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expanded,additions} from '../src/expanded-suite'
import {matches} from '../src/graders'
import {reproduce} from '../scripts/reproduce'
import {caseList} from '../src/observations'
import {single} from '../src/workflow'
import {trial,type Grade} from '../src/workflow-run'

test('100 distinct expanded tasks have working references and new drafts fail',()=>{
  const tasks=Object.values(expanded).flat()
  expect(tasks.length).toBe(100)
  expect(new Set(tasks.map(t=>t.id)).size).toBe(100)
  const batch=[...tasks,...additions].map((t,i)=>({files:i<100?t.answer:t.files,inputs:[t.example,...t.checks].map(c=>c[0])}))
  const results=batchGrade(batch)
  tasks.forEach((t,i)=>{
    const changes=Object.keys(t.files).filter(k=>t.files[k]!==t.answer[k]).map(file=>({op:'write',file}))
    for(const [j,c] of [t.example,...t.checks].entries()) expect(matches(c,results[i][j],changes),t.id).toBe(true)
  })
  additions.forEach((t,i)=>{
    expect(matches(t.example,results[100+i][0],[]),t.id).toBe(false)
    t.checks.forEach((check,j)=>{
      if(check[2]==='preserves@1') expect(matches(check,results[100+i][j+1],[]),t.id).toBe(true)
    })
  })
},30000)

test('preservation requires the expected behavior before and after editing',async()=>{
  const task=additions.find(t=>t.id==='keep-zero')!
  const grade:Grade=async(files,inputs)=>batchGrade([{files,inputs}])[0]
  const run=(body:string)=>trial(single('baseline'),{...task,files:{'solution.js':body}},async()=>({files:task.answer}),grade)
  expect((await run('function solve(x){return x}')).passed).toBe(true)
  expect((await run('function solve(x){return 42}')).passed).toBe(false)
  expect((await run('function solve(x){return undefined}')).passed).toBe(false)
},15000)

test('reproduction validates before approval, saves once and rejects passing drafts',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'breeder-repro-'))
  const grade:Grade=async(files,inputs)=>JSON.parse(execFileSync('node',['scripts/isolate.cjs'],{
    input:JSON.stringify({files,inputs,detailed:true}),encoding:'utf8'}))
  try{
    const row={prompt:'absolute',files:{'solution.js':'function solve(x){return x}'},
      answer:{'solution.js':'function solve(x){return Math.abs(x)}'},example:[-2,2] as [number,number],checks:[[1,1] as [number,number]]}
    await expect(reproduce(dir,'project','bad-preservation',{
      ...row,checks:[[-3,3,'preserves@1']]
    },grade)).rejects.toThrow('보존')
    expect(caseList(dir,'project')).toHaveLength(0)
    const valid=await reproduce(dir,'project','preserved',{...row,checks:[[3,3,'preserves@1']]},grade)
    expect(valid.added).toBe(1)
    const preview=await reproduce(dir,'project','case',row,grade)
    expect(caseList(dir,'project')).toHaveLength(0)
    await reproduce(dir,'project','case',row,grade,preview.approval)
    expect(caseList(dir,'project')).toHaveLength(1)
    expect((await reproduce(dir,'project','case',row,grade)).added).toBe(0)
    await expect(reproduce(dir,'project','other',{...row,example:[1,1]},grade)).rejects.toThrow('재현')
    await expect(reproduce(dir,'project','other',{...row,checks:[[1,3]]},grade)).rejects.toThrow('수정')
  }finally{rmSync(dir,{recursive:true,force:true})}
},20000)
