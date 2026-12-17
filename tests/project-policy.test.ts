import {test,expect} from 'bun:test'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {projectSets,projectPolicy} from '../scripts/project-policy'
import {fingerprint} from '../src/workflow'
import {revalidate} from '../scripts/project-release'
import {single} from '../src/workflow'
import {loadReport} from '../scripts/rollout'

const cases=JSON.parse(JSON.stringify([
  {schema:4,task:'sort-list',family:'sorting',split:'discovery',prompt:'Sort numbers',
    files:{'sort.js':'function solve(x){return x.sort((a,b)=>a-b)}'},example:[[1],[1]],
    publicProbes:[[[2,1],true,'sortedPermutation@1']],checks:[[[4,2,2],true,'sortedPermutation@1']]},
  {schema:4,task:'read-guide',family:'docs',split:'screen',prompt:'Keep title',
    files:{'guide.md':'Welcome'},example:['guide.md','Welcome'],checks:[['guide.md','Wel','contains@1']]},
  {schema:4,task:'double-value',family:'arithmetic',split:'holdout',prompt:'Double input',
    files:{'math.ts':'function solve(x:number){return x*2}'},example:[1,2],checks:[[12345,24690]]}
]))
test('answerless project phases validate partitions and bind approval to private checks',async()=>{
  expect(()=>projectSets(cases.slice(1))).toThrow()
  expect(()=>projectSets([...cases,cases[0]])).toThrow('Duplicate')
  expect(()=>projectSets([...cases.slice(0,2),{...cases[2],family:'docs'}])).toThrow()
  const config={model:'deepseek-flash',requests:10,cost:1}
  const preview=await projectPolicy('.','demo',cases,config)
  expect(preview.plan?.execution.budget.range).toEqual({minimum:5,maximum:9})
  await expect(projectPolicy('.','demo',cases,config,preview.signature,false)).rejects.toThrow('승인')
  const changed=structuredClone(cases)
  changed[2].checks=[[5,10]]
  await expect(projectPolicy('.','demo',changed,config,preview.signature,true)).rejects.toThrow('승인')
})
test('offline mixed project saves a nondeployable policy excluding private answers',async()=>{
  const root=mkdtempSync(join(tmpdir(),'breeder-project-'))
  try{
    const result=await projectPolicy(root,'demo',cases,undefined,undefined,false,undefined,'evidence')
    if(!result.id) throw Error('No report')
    const raw=readFileSync(join(root,result.id+'.json'),'utf8')
    const report=JSON.parse(raw)
    const {digest,...pack}=report.package
    expect(digest).toBe(fingerprint(pack))
    expect(pack.validation).toEqual({count:1,passed:1,baseline:1,reviews:0})
    expect(report.discovery[0].base.passed).toBe(true)
    expect(report.screen[0].base.passed).toBe(true)
    expect(report.usage.calls).toBe(0)
    expect(raw).not.toContain('[12345,24690]')
    expect(pack.enabled).toBe(false)
    await expect(revalidate(root,'demo',single('baseline'),result.id,cases,{model:'deepseek-flash',requests:30,cost:1})).rejects.toThrow('온라인')
    expect(()=>loadReport(root,result.id,'demo',false,true)).toThrow()
  }finally{rmSync(root,{recursive:true})}
},20000)
