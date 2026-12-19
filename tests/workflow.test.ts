import { test,expect } from 'bun:test'
import { compile,executeFlow,single } from '../src/workflow'
import { strategies } from '../src/strategy'

test('workflow import preserves instructions and rejects cycles or disconnected nodes',async ()=>{
  const flow = single('full')
  expect(flow.nodes[0].instruction).toBe(strategies.full)
  expect((await executeFlow(flow,async ()=>({files:{}}))).hash).toBe(compile(flow))
  flow.nodes.push({kind:'test',from:[1]})
  expect(()=>compile(flow)).toThrow()
  flow.nodes[1]={kind:'solve',from:[]}
  expect(()=>compile(flow)).toThrow()
})

import { branches,trial } from '../src/workflow-run'
import { projects } from '../src/code-tasks'
test('independent candidates see only public input; private tests run after selection',async ()=>{
  const task = projects[0]
  const checks:number[] = []
  const run = await trial(branches(['a','b']),task,async (input,id)=>{
    expect(Object.keys(input).sort()).toEqual(['example','files','prompt'])
    return {files:id==='b'?task.answer:task.files}
  }, async (files,inputs)=>{
    checks.push(inputs.length)
    return inputs.map(()=>({kind:'value',value:files['solution.ts']===task.answer['solution.ts']?0:1}))
  })
  expect(checks).toEqual([1,1,task.checks.length+1])
  expect(run.artifact).toEqual(task.answer)
  expect(run.passed).toBeFalse()
})

import { searchFlows } from '../src/workflow-search'
test('evolution measures review removal and avoids duplicate plans',async ()=>{
  const {history,winner,effects} = await searchFlows(async flow=>({passed:Number(flow.nodes.some(n=>n.kind==='review')),cost:flow.nodes.length}))
  expect(winner.genome.review).toBeTrue()
  expect(effects[0].passes).toBe(1)
  expect(new Set(history.map(r=>r.hash)).size).toBe(history.length)
})

import { gap } from '../src/arena'
test('frontier gap only for positive comparable gaps',()=>{
  expect(gap(.6,.78,.8).closed).toBeCloseTo(.9)
  expect(gap(.8,.9,.7).closed).toBeNull()
})

test('adaptive review spends extra calls only when needed on simple tasks',async ()=>{
  const task={...projects[0],prompt:'double',files:{'a.js':'x'},example:[1,2] as [number,number],checks:[]}
  for (const success of [true,false]) {
    let calls=0
    await trial(branches(['solve'],true),task,async ()=>{calls++;return {files:task.files}},
      async ()=>[{kind:'value',value:success?2:1}],undefined,true)
    expect(calls).toBe(success?1:2)
  }
})

import { sandbox } from '../scripts/project-sandbox'
test('sandbox refuses mutable images or paths outside a project before launching',async ()=>{
  await expect(sandbox('latest',{})).rejects.toThrow()
  await expect(sandbox('local@sha256:'+'a'.repeat(64),{'../x':'x'})).rejects.toThrow()
})

import {cachedGrade} from '../src/workflow-run'
test('only identical discovery checks share computation',async ()=>{
  let calls=0
  const check=cachedGrade(async ()=>{calls++;return []})
  await Promise.all([check({},[1]),check({},[1]),check({},[2])])
  expect(calls).toBe(2)
})

import {qualifies} from '../scripts/rollout'
test('deployment counts task wins, rejects regression and incomplete repetitions',()=>{
  const rows=Array.from({length:8},(_,i)=>[0,1].flatMap(repeat=>['A','B','E'].map(arm=>({arm,task:String(i),repeat,passed:arm==='E'})))).flat()
  expect(qualifies(rows)).toBeTrue()
  rows[0].passed=true
  rows[2].passed=false
  expect(qualifies(rows)).toBeFalse()
  expect(qualifies(rows.slice(1))).toBeFalse()
})

import {interval,latency} from '../src/evaluation'
test('independent task interval and latency',()=>{
  expect(interval(0,0)).toBeNull()
  expect(interval(8,8)![0]).toBeCloseTo(.676,2)
  expect(latency([3,1,2])).toEqual({mean:2,median:2,p95:3})
})

import {recovery} from '../scripts/recovery'
import {Spending} from '../src/spending'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
test('resume completed calls only and reject uncertain charges',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-'))
  try {
    const path=join(dir,'resume')
    const spend=new Spending({requests:3})
    const driver=()=>recovery(path,'x')('worker',async (_,instruction)=>{
      if (instruction) throw Error('offline')
      return {files:{},usage:{inputTokens:1,outputTokens:1}}
    },spend)
    await driver()(projects[0],'',0)
    expect((await driver()(projects[0],'',0)).cached).toBeTrue()
    await expect(driver()(projects[0],'error',0)).rejects.toThrow()
    expect(driver).toThrow()
  } finally {rmSync(dir,{recursive:true,force:true})}
})

test('probe invalid outputs break public ties without inspecting private checks',async()=>{
  const t=projects[0]
  const result=await trial(branches(['bad','good']),t,async(_,p)=>({files:p==='bad'?t.files:t.answer}),
    async(files,xs)=>xs.map(()=>xs.length===3 && files['solution.ts']===t.files['solution.ts']?{kind:'invalid'}:{kind:'value',value:0}))
  expect(result.artifact).toEqual(t.answer)
})

test('constrained proposer contributes to the cost frontier',async()=>{
  const run=await searchFlows(async flow=>({passed:Number(flow.nodes[0].instruction==='fix'),cost:1}),2,undefined,async()=>({prompts:['fix'],review:false}))
  expect(run.frontier).toEqual([run.winner.hash])
  expect(run.winner.genome.prompts).toEqual(['fix'])
})

import {arena} from '../src/arena'
test('concurrent arms use their own usage and matched budget',async()=>{
  const arms=[1,2].map(usd=>({id:String(usd),model:'test',flow:single('full'),cost:()=>77,solve:async()=>({files:projects[0].answer,usd})}))
  const result=await arena([projects[0]],arms,async()=>[],1,2)
  expect(result.rows.map(r=>r.cost)).toEqual([1,2])
  expect(result.matched.cost.cap).toBe(1)
})

import {matches} from '../src/graders'
test('permutation checks preserve duplicates; damaged review is reverted',async()=>{
  expect(matches([[2,1,1],true,'sortedPermutation@1'],{kind:'value',value:[1,2]},[])).toBeFalse()
  const task=projects[0]
  const r=await trial(branches(['a'],true),task,async()=>({files:task.answer}),
    async files=>[{kind:'value',value:files['solution.ts']===task.answer['solution.ts']?0:1}],undefined,false,async()=>({files:task.files}))
  expect(r.diagnostics.damaged).toBe(1)
  expect(r.artifact).toEqual(task.answer)
})

import {materialize} from '../src/workflow-search'
test('repair branches skip clean probes and reject unknown operations',async()=>{
  const g={prompts:[''],review:false,routes:[{start:'inspect',steps:['repair']}]} as const
  const flow=materialize(structuredClone({...g,prompts:[''],routes:[{start:'inspect',steps:['repair']}]} as import('../src/workflow-search').Genome))
  expect(()=>materialize({...g,prompts:[''],routes:[{start:'shell' as never,steps:[]}]})).toThrow()
  let calls=0
  const t=projects[0]
  await trial(flow,t,async()=>{calls++;return {files:t.answer}},async(_,xs)=>xs.map(()=>({kind:'value',value:t.example[1]} as any)))
  expect(calls).toBe(1)
})

import {dominated} from '../src/workflow-search'
test('early screening keeps cheaper alternatives and possible ties',()=>{
  const prior=[{passed:5,cost:2}]
  expect(dominated(2,6,0,2,prior)).toBeTrue()
  expect(dominated(2,6,0,1,prior)).toBeFalse()
  expect(dominated(2,6,1,2,prior)).toBeFalse()
})

import {budgets} from '../src/trial-budget'
test('independent per-task quotas count exhausted attempts as failures',async()=>{
  const t=projects[0]
  const arms=[1,2].map(n=>({id:String(n),model:'x',cost:()=>0,flow:branches(Array(n).fill('')),solve:async()=>{
    budgets.getStore()!.reserve(1,1,{provider:'openai',model:'x',inputPrice:1,outputPrice:1})(1,1)
    return {files:t.answer}
  }}))
  const result=await arena([t],arms,async()=>[],1,2,undefined,{calls:1})
  expect(result.scores.map(s=>s.exhausted)).toEqual([0,1])
})

import {equivalence} from '../src/arena'
test('ties with little evidence cannot establish equivalence',()=>{
  expect(equivalence(Array(8).fill(0)).equivalent).toBeFalse()
  expect(equivalence(Array(3000).fill(0)).equivalent).toBeTrue()
})

import {sessionTask} from '../src/virtual'
test('session drafts do not need reference solutions',()=>{
  const draft={schema:4,task:'session-test',family:'session',split:'discovery',prompt:'add one',files:{'a.js':'function solve(x){return x}'},example:[0,1],checks:[[1,2]]}
  expect(sessionTask(draft as any).id).toBe('session-test')
  expect(()=>sessionTask({...draft,files:{'../a.js':'bad'}} as any)).toThrow()
})

import {harbor} from '../scripts/evaluators'
test('external rewards never authorize deployment',async()=>{
  expect(await harbor({reward:1})).toMatchObject({deployable:false,passed:true})
  expect((await harbor({accuracy:0.8})).passed).toBeNull()
  await expect(harbor({reward:'1'})).rejects.toThrow()
})

import {RaceJob} from '../scripts/race-job'
test('race cancellation is scoped and stops at next boundary',async()=>{
  const job=new RaceJob('one')
  expect(()=>job.status('two',job.id,true)).toThrow()
  await job.run(async progress=>{
    progress('search','a',1)
    job.status('one',job.id,true)
    progress('search','b',2)
  })
  expect(job.status('one',job.id)).toMatchObject({running:false,task:'a',stopping:true,failure:'실험을 중지했어요.'})
})

import {trackModel} from '../src/model-version'
test('replayed calls and new responses must resolve to the same model',async()=>{
  const state={worker:'abc'}
  const checked=trackModel('worker',state,async()=>({files:{},model:'xyz',cached:true}))
  await expect(checked(projects[0],'',0)).rejects.toThrow()
  expect(state.worker).toBe('abc')
})

import {client} from '../src/arena'
test('a request hitting its task deadline does not stop the next arm',async()=>{
  const old=process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY='local-test'
  try {
    const spend=new Spending({requests:1})
    const wait=Object.assign(async (_url:unknown,init?:RequestInit)=>new Promise<Response>((_,reject)=>{
      const signal=init!.signal!
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    }),{preconnect:fetch.preconnect})
    const slow=client({provider:'deepseek',model:'deepseek-v4.1-flash-1214',inputPrice:1,outputPrice:1},spend,wait)
    const arm={model:'test',flow:single('full'),cost:()=>0}
    const result=await arena([projects[0]],[
      {...arm,id:'A',solve:slow},
      {...arm,id:'B',solve:async()=>({files:projects[0].answer})}
    ],async()=>[],1,1,undefined,{calls:1,ms:50})
    expect(result.rows.map(r=>r.exhausted)).toEqual([true,false])
    expect(spend.requests).toBe(1)
  } finally {
    if(old===undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY=old
  }
})

test('document probes only use the public filename and skip unnecessary repair',async()=>{
  const task=sessionTask({schema:4,task:'document-case',family:'document',split:'discovery',
    prompt:'update text',files:{'a.txt':'old'},answer:{'a.txt':'new'},example:['a.txt','new'],checks:[['a.txt','new']]})
  const flow=materialize({prompts:[''],review:false,routes:[{start:'solve',steps:['repair']}]})
  let calls=0
  const result=await trial(flow,task,async()=>{calls++;return {files:task.answer}},
    (files,inputs)=>Promise.resolve(inputs.map(name=>typeof name==='string' && Object.hasOwn(files,name)
      ? {kind:'value',value:files[name]} : {kind:'invalid'})))
  expect(result.passed).toBeTrue()
  expect(calls).toBe(1)
})

import {compete} from '../scripts/competition'
import {randomUUID} from 'node:crypto'
import {storage} from '../src/project-state'
import {importCases} from '../src/observations'
import type {Virtual} from '../src/virtual'

test('offline competition keeps separate answers for tasks with identical prompts',async()=>{
  const root=mkdtempSync(join(tmpdir(),'offline-competition-'))
  const key=fingerprint(randomUUID())
  const registry=storage(true)
  const cases:Virtual[]=['first','second'].map(name=>({
    schema:4,task:name,split:'holdout',family:'docs',prompt:'Remove the prefix',
    files:{'note.txt':'prefix '+name},answer:{'note.txt':name},
    example:['note.txt',name],checks:[['note.txt','prefix','notContains@1']]
  }))
  try{
    const {approval}=importCases(registry,key,cases)
    importCases(registry,key,cases,approval)
    const summary=await compete(root,key,single('baseline'))
    if(!('scores' in summary)) throw Error('Expected completed offline competition')
    for(const score of summary.scores) expect(score.rate,score.id).toBe(1)
  }finally{
    rmSync(join(registry,'cases',key+'.jsonl'),{force:true})
    rmSync(root,{recursive:true,force:true})
  }
},60000)

test('optional controls require four worker solves per repetition and task',async()=>{
  const model={provider:'deepseek' as const,model:'deepseek-v4.1-flash-1214',inputPrice:1,outputPrice:1}
  const plan=(requests:number,controls:boolean)=>compete('.','e'.repeat(64),single('baseline'),
    {worker:model,frontier:model,controls,requests,cost:1,candidates:2})
  const base=await plan(10000,false)
  if(!('plan' in base) || !base.plan) throw Error('Expected preflight')
  const minimum=base.plan.estimate.minimum.worker+8*base.plan.estimate.holdout
  await expect(plan(minimum-1,true)).rejects.toThrow('최소 요청 수 미달')
  expect(await plan(minimum,true)).toMatchObject({plan:{estimate:{minimum:{worker:minimum}}}})
})

import {blockedRuns} from '../scripts/rollout'
test('new deployments retain prior suspension ids and merge subsequent failures',()=>{
  const old={recheck:{id:'a',reason:'failure',at:1}}
  const deployed={blockedRuns:blockedRuns(old,{})}
  expect(blockedRuns(deployed)).toEqual(['a'])
  const stopped={recheck:{id:'b',reason:'failure',at:2}}
  expect(blockedRuns(deployed,stopped,old)).toEqual(['a','b'])
})

test('invalid non-array optimizer routes fall back to local mutations',async()=>{
  for(const routes of [false,0,'',null]){
    const result=await searchFlows(async()=>({passed:1,cost:1}),2,undefined,
      async()=>({prompts:['invalid proposal'],review:false,routes}))
    expect(result.history.length).toBe(2)
    expect(result.history[1].genome.prompts).not.toContain('invalid proposal')
  }
})

test('branch removal effects retain the surviving instruction and route',async()=>{
  const seen:string[][]=[]
  const result=await searchFlows(async flow=>{
    seen.push(flow.nodes.map(node=>node.kind+(node.instruction?' '+node.instruction:'')))
    return {passed:1,cost:1}
  },1,{prompts:['a','b'],review:false,routes:[
    {start:'inspect',steps:['repair']},
    {start:'specify',steps:['finalize']}
  ]})
  expect(result.effects.length).toBe(2)
  expect(seen.slice(1)).toEqual([
    ['specify b','finalize','test','select'],
    ['inspect a','probe','repair','test','select']
  ])
})

import {publishReport} from '../scripts/competition'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {fingerprint} from '../src/workflow'
test('receipt failure leaves no published or partial report and allows another attempt',()=>{
  const root=mkdtempSync(join(tmpdir(),'report-'))
  try {
    const path=join(root,'run.json')
    const report={id:'run'}
    expect(()=>publishReport(path,report,()=>{throw Error('disk full')})).toThrow('disk full')
    expect(readdirSync(root)).toEqual([])
    publishReport(path,report,event=>{
      expect(existsSync(path)).toBeFalse()
      expect(event).toEqual({completed:true,hash:fingerprint(report)})
    })
    expect(()=>publishReport(path,{id:'other'},()=>{})).toThrow('already exists')
    expect(JSON.parse(readFileSync(path,'utf8'))).toEqual(report)
  } finally {rmSync(root,{recursive:true,force:true})}
})

import {reserveHoldouts} from '../scripts/competition'
test('failed holdout reservations release only newly acquired tasks',()=>{
  const root=mkdtempSync(join(tmpdir(),'holdout-'))
  try {
    reserveHoldouts(root,['old'],'same',true,false)
    reserveHoldouts(root,['taken'],'another',true,false)
    expect(()=>reserveHoldouts(root,['old','new','taken'],'same',true,true)).toThrow('unused tasks')
    expect(existsSync(join(root,'new'))).toBeFalse()
    expect(readFileSync(join(root,'old'),'utf8')).toBe('same')
    expect(readFileSync(join(root,'taken'),'utf8')).toBe('another')
    reserveHoldouts(root,['old','new'],'same',true,true)
    expect(readFileSync(join(root,'new'),'utf8')).toBe('same')
  } finally {rmSync(root,{recursive:true,force:true})}
})
