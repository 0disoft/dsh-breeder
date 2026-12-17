import {test,expect} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {mkdtempSync,mkdirSync,appendFileSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {graphOf,splitTask,joinTask,checkEvidence} from '../src/experiment'
import {compile,executeFlow,fingerprint} from '../src/workflow'
import {branches,trial} from '../src/workflow-run'
import {sessionTask,type Virtual} from '../src/virtual'
import type {Graph} from '../src/graph'
import {workflow} from '../scripts/workflow-service'
import {loadReport} from '../scripts/rollout'
import {publishReport} from '../scripts/competition'
import {workflowContract} from '../src/versions'
import {materialize} from '../src/workflow-plan'

const source:Virtual={schema:4,task:'addition',family:'math',split:'screen',prompt:'add one',
  files:{'a.js':'function solve(x){return x}'},answer:{'a.js':'function solve(x){return x+1}'},
  example:[1,2],publicProbes:[[2,3]],checks:[[3,4]]}

test('bundle round trip and partition, grading and execution integrity',()=>{
  const bundle=splitTask(source)
  expect(joinTask(JSON.parse(JSON.stringify(bundle)))).toEqual(source)
  expect(Object.keys(bundle.task).sort()).toEqual(['example','files','id','prompt'])
  for(const change of [{task:{...bundle.task,answer:source.answer}},{manifest:{...bundle.manifest,split:'holdout' as const}},
    {evaluation:{checks:[]}},{probes:{checks:[]}}]){
    expect(()=>joinTask({...bundle,...change})).toThrow('manifest')
  }
})

test('branch retry has unique step identities, data parents and finite limits',async()=>{
  const graph:Graph={schema:2,entry:'draft',output:'done',limits:{maxCalls:2,maxSteps:5},nodes:{
    draft:{kind:'solve',inputs:[],next:'check',maxVisits:2},
    check:{kind:'test',inputs:['draft'],onPass:'done',onFail:'draft',maxVisits:2},
    done:{kind:'select',inputs:['check']}
  }}
  const run=await executeFlow(graph,async(_,__,i)=>({files:{},pass:i===3}))
  expect(run.steps.map(s=>s.visit)).toEqual([1,1,2,2,1])
  expect(new Set(run.steps.map(s=>s.instance)).size).toBe(5)
  expect(run.steps[3].parents).toEqual([run.steps[2].instance])
  expect(run.steps.every(s=>s.runId===run.steps[0].runId&&s.inputHash.length===64)).toBe(true)
  await expect(executeFlow(graph,async()=>({files:{},pass:false}))).rejects.toThrow('limit')
  graph.limits.maxSteps=4
  await expect(executeFlow(graph,async(_,__,i)=>({files:{},pass:i===3}))).rejects.toThrow('limit')
  graph.limits.maxCalls=1
  let calls=0
  await expect(trial(graph,sessionTask(source),async()=>{calls++;return {files:source.files}},async()=>[])).rejects.toThrow('call limit')
  expect(calls).toBe(1)
  delete graph.nodes.check.onPass
  expect(()=>compile(graph)).toThrow()
})

test('converted workflows retain output and hide grading inputs',async()=>{
  const flow=branches(['draft'])
  for(const input of [flow,graphOf(flow)]){
    const result=await trial(input,sessionTask(source),async task=>{
      expect(Object.keys(task).sort()).toEqual(['example','files','prompt'])
      return {files:source.answer}
    },async(_,inputs)=>inputs.map(value=>({kind:'value',value:Number(value)+1})))
    expect(result.passed).toBe(true)
    expect(result.artifact).toEqual(source.answer)
  }
})

test('signed experiment checks arbitrary arm labels and repeat counts against the graph',()=>{
  const root=mkdtempSync(join(tmpdir(),'breeder-v3-'))
  try{
    const id=randomUUID()
    const tasks=Array.from({length:8},(_,i)=>'task'+i)
    const experiment={arms:['before','after'],candidate:'after',baselines:['before'],tasks,repeats:3}
    const genome={prompts:['draft'],review:false}
    const flow=materialize(genome)
    const graph=graphOf(flow)
    const rows=tasks.flatMap(task=>[0,1,2].flatMap(repeat=>experiment.arms.map(arm=>({
      arm,task,repeat,passed:arm==='after',exhausted:false,hash:compile(graph)
    }))))
    expect(checkEvidence(experiment,rows)).toBe(true)
    expect(()=>checkEvidence(experiment,rows.slice(1))).toThrow()
    expect(()=>checkEvidence(experiment,[rows[1],...rows.slice(1)])).toThrow()
    expect(()=>checkEvidence(experiment,[{...rows[0],exhausted:true},...rows.slice(1)])).toThrow()
    expect(checkEvidence(experiment,[{...rows[0],passed:true},{...rows[1],passed:false},...rows.slice(2)])).toBe(false)
    const plan={api:3,key:'abc',custom:true,config:{final:true},contract:workflowContract,experiment,
      execution:{suite:'competition',deploymentCandidate:true,mode:'api',repeats:3,counts:{holdout:8},manifests:[[],[],tasks.map(id=>({id}))]}}
    const report={id,api:3,kind:'competition',format:'breeder-review-v4',plan,signature:fingerprint(plan),rows,
      summary:{offline:false},graphs:{before:graph,after:graph},search:{winner:{genome,hash:compile(flow)}}}
    const file=join(root,id+'.json')
    publishReport(file,report,event=>appendFileSync(file+'l',JSON.stringify(event)))
    expect(loadReport(root,id,'abc',false,true).id).toBe(id)
    rows[1].hash='different'
    writeFileSync(file,JSON.stringify(report))
    writeFileSync(file+'l',JSON.stringify({completed:true,hash:fingerprint(report)}))
    expect(()=>loadReport(root,id,'abc',false,true)).toThrow('Changed experiment')
  }finally{rmSync(root,{recursive:true})}
})

test('migration requires the preview signature and never activates or alters v2',async()=>{
  const key=randomUUID().replaceAll('-','').repeat(2)
  const dir=(v:string)=>join(homedir(),'.dsh-breeder',v,key)
  mkdirSync(dir('v2'),{recursive:true})
  try{
    const legacy=join(dir('v2'),'deployment.json')
    writeFileSync(legacy,'{"percent":50}')
    const preview=await workflow(key,'migrate')
    const file=join(dir('v3'),'import-'+preview.signature+'.json')
    await expect(workflow(key,'migrate',{},'wrong')).rejects.toThrow()
    expect(existsSync(file)).toBe(false)
    for(let i=0;i<2;i++) await workflow(key,'migrate',{},preview.signature)
    expect(JSON.parse(readFileSync(file,'utf8')).enabled).toBe(false)
    expect((await workflow(key,'status')).legacyActive).toBe(true)
    await workflow(key,'rollback')
    expect(readFileSync(legacy,'utf8')).toBe('{"percent":50}')
  }finally{for(const v of ['v2','v3']) rmSync(dir(v),{recursive:true,force:true})}
})
