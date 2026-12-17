import {test,expect} from 'bun:test'
import {sessionTask,virtualTask,type Virtual} from '../src/virtual'
import {projectCases} from '../src/observations'
import {reproduce} from '../scripts/reproduce'
import {trial,branches,type Grade} from '../src/workflow-run'
import {materialize} from '../src/workflow-plan'
import {runPlan,runUsage,stageUsage} from '../src/run-contract'
import {Spending} from '../src/spending'
import {discovery,screen,holdout} from '../src/hard-suite'

const row:Virtual={schema:4,task:'increment',family:'math',split:'holdout',prompt:'add one',
  files:{'solution.js':'function solve(x){return 2}'},answer:{'solution.js':'function solve(x){return x+1}'},
  example:[1,2],publicProbes:[[0,1]],checks:[[8,9]]}
const task=sessionTask(row)
const grade:Grade=async(files,xs)=>xs.map(x=>({kind:'value',value:files['solution.js']===row.answer['solution.js']?Number(x)+1:2}))

test('optional public checks survive storage and session validation',()=>{
  const {publicProbes,...legacy}=row
  expect(virtualTask(legacy)).not.toHaveProperty('publicProbes')
  expect(task.publicProbes).toEqual(publicProbes)
  expect(projectCases('','',row.split,[row])).toEqual([task])
  expect(()=>sessionTask({...row,publicProbes:[]})).toThrow()
  expect(()=>sessionTask({...row,publicProbes:Array(13).fill([0,1])})).toThrow()
  expect(()=>sessionTask({...row,publicProbes:[[8,3]]})).toThrow('Conflicting')
})

test('reproduction rejects an answer failing only a public boundary',async()=>{
  await expect(reproduce('','', 'test', {...row,example:[8,9],checks:[[1,2]]},
    async(files,xs)=>xs.map(x=>({kind:'value',value:x===0?2:files['solution.js']===row.answer['solution.js']?Number(x)+1:2}))))
    .rejects.toThrow('수정 코드')
})

test('public probes break ties before private grading and trigger targeted repair',async()=>{
  const seen:unknown[][]=[]
  const result=await trial(branches(['bad','good']),task,async(_,p)=>({files:p==='bad'?row.files:row.answer}),
    async(f,xs)=>{seen.push(xs);return grade(f,xs)})
  expect(result.passed).toBeTrue()
  expect(seen.filter(xs=>xs.includes(8))).toEqual([[1,0,8]])
  for(const step of ['repair','review'] as const){
    const flow=materialize({prompts:[''],review:false,routes:[{start:'solve',steps:[step],...(step==='review'?{when:'evidence'}:{})}]})
    const repaired=await trial(flow,task,async()=>({files:row.files}),grade,undefined,true,async(input,hint)=>{
      expect(input).not.toHaveProperty('checks')
      expect(hint).toContain('[[0,1]]')
      expect(hint).not.toContain('[8,9]')
      return {files:row.answer}
    })
    expect(repaired.passed).toBeTrue()
    expect(repaired.diagnostics.corrected).toBe(1)
  }
})

test('run contract distinguishes shared limits, final evaluation and independent usage',()=>{
  const sets={discovery,screen,holdout}, roles={worker:'flash'}
  const config={requests:100,cost:1,final:true}
  const api=runPlan('competition',sets,config,roles,true)
  expect(api.deploymentCandidate).toBeTrue()
  expect(api.limits.scope).toBe('per-role')
  expect(runPlan('competition',sets,{...config,final:false},roles,true).deploymentCandidate).toBeFalse()
  expect(runPlan('competition',{...sets,holdout:holdout.slice(0,7)},config,roles,true).deploymentCandidate).toBeFalse()
  const offline=runPlan('expanded',sets,undefined,roles)
  expect(offline.mode).toBe('offline')
  expect(runUsage(offline,[]).usd).toBeNull()
  const account=runPlan('adaptive',sets,{requests:100,account:true},roles)
  expect(account.repeats).toBe(4)
  expect(account.limits.scope).toBe('shared')
  const hard=runPlan('hard',sets,config,roles)
  expect(hard.repeats).toBe(2)
  expect(hard.deploymentCandidate).toBeFalse()
  const spend=new Spending({requests:2,inputPrice:1,outputPrice:1})
  spend.reserve(10,10)
  const shared={calls:1,tokens:10,usd:0.1}
  const usage=runUsage(api,[spend,undefined],shared)
  expect(usage).toEqual({calls:1,tokens:20,usd:spend.cost,independent:{calls:2,tokens:30,usd:spend.cost+0.1}})
  expect(runUsage(account,[spend],shared).independent.usd).toBeNull()
})

test('aggregate limits count separate roles even on the same model and exclude missing roles',()=>{
  const sets={discovery,screen,holdout}, roles={worker:'flash',frontier:'flash',optimizer:'flash',reviewer:undefined}
  const api=runPlan('competition',sets,{requests:500,cost:0.5},roles)
  expect(api.budget).toEqual({pools:3,requests:1500,usd:1.5,range:undefined})
  expect(runPlan('expanded',sets,{account:true,requests:500},roles).budget.usd).toBeNull()
  expect(runPlan('competition',sets,undefined,roles).budget.requests).toBe(0)
  expect(()=>runPlan('competition',sets,{requests:Number.MAX_SAFE_INTEGER},roles)).toThrow('상한')
})

test('stage totals separate restored usage and charge each role only once',()=>{
  const worker=new Spending({requests:5,inputPrice:1,outputPrice:2})
  const reviewer=new Spending({requests:5,inputPrice:2,outputPrice:3})
  const plan=runPlan('competition',{discovery,screen,holdout},{requests:5,cost:1},{worker:'flash',reviewer:'flash'})
  worker.reserve(2,3)({inputTokens:2,outputTokens:3})
  const {finish,stages}=stageUsage(plan,[worker,undefined,reviewer])
  worker.reserve(2,2)({inputTokens:1,outputTokens:1})
  reviewer.reserve(5,5)({inputTokens:4,outputTokens:3})
  finish('discovery')
  finish('screen')
  worker.reserve(3,3)({inputTokens:3,outputTokens:3})
  finish('holdout')
  expect(stages.restored?.tokens).toBe(5)
  expect(stages.discovery?.tokens).toBe(9)
  expect(stages.discovery?.calls).toBe(2)
  expect(stages.screen).toEqual({calls:0,tokens:0,usd:0})
  expect(stages.holdout?.tokens).toBe(6)
  expect(Object.values(stages).reduce((sum,row)=>sum+(row.usd??0),0)).toBeCloseTo(worker.cost+reviewer.cost,12)
  const account=stageUsage(runPlan('hard',{discovery,screen,holdout},{account:true,requests:10},{worker:'flash'}),[worker])
  expect(account.stages.restored?.usd).toBeNull()
})
