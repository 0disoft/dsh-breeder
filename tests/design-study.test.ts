import {expect,test} from 'bun:test'
import {compareDesigns,planDesign,routeDesign,type Planner} from '../src/design-study'
import {codeTasks,projects} from '../src/code-tasks'
import type {Observation} from '../src/tool-evolution'
import type {Task} from '../src/workflow'

const a={approach:'minimal',risk:'regression',check:'test unchanged inputs'}
const b={...a,approach:'derive from invariant'}
const strong={contract:4,preservation:4,scope:2,verification:4}
const weak={...strong,contract:2,scope:4}
const usage={inputTokens:10,outputTokens:5}
const planner:Planner=async (challenge,_,index)=>{
  expect(Object.keys(challenge).sort()).toEqual(['example','files','prompt'])
  if(index<2) {
    expect(challenge.prompt).not.toContain(a.approach)
    return {files:index===0?a:b,usage}
  }
  const {first}=JSON.parse(challenge.prompt)
  return {files:first.approach===a.approach?{first:weak,second:strong}:{first:strong,second:weak},usage}
}

test('independent plans use public inputs and selection handles reversed order',async()=>{
  for(const reverse of [true,false]){
    const result=await planDesign(codeTasks[0],'pair',planner,reverse)
    expect(result).toMatchObject({requests:3,tokens:45,selected:'B',scores:{A:weak,B:strong}})
  }
  expect(await planDesign(codeTasks[0],'direct',planner)).toMatchObject({requests:0,tokens:0})
  expect(await planDesign(codeTasks[0],'single',planner)).toMatchObject({requests:1,selected:'A',tokens:15})
})

test('duplicate designs skip scoring and ties retain the local plan',async()=>{
  const task=codeTasks[0]
  let calls=0
  const same=await planDesign(task,'pair',async()=>{calls++;return {files:a}})
  expect(calls).toBe(2)
  expect(same).toMatchObject({selected:'A',duplicate:true,tokens:null})
  const tie=await planDesign(task,'pair',async (t,s,i)=>i===2?{files:{first:strong,second:strong}}:planner(t,s,i),true)
  expect(tie.selected).toBe('A')
})

test('malformed proposals and scores stop before any implementation',async()=>{
  for(const invalid of [{...a,patch:'code'},{...a,risk:''},{...a,check:'x'.repeat(401)}]){
    await expect(planDesign(codeTasks[0],'pair',async()=>({files:invalid}))).rejects.toThrow('proposal')
  }
  for(const score of [-1,5,1.5,'4',null]){
    await expect(planDesign(codeTasks[0],'pair',async(t,s,i)=>i===2?
      {files:{first:strong,second:{...strong,scope:score}}}:planner(t,s,i))).rejects.toThrow('score')
  }
})

function observation(task:Task,passed:boolean):Observation {
  return {task:task.id,passed,reproduced:true,verified:true,requests:5,elapsedMs:30,tokens:100,
    events:[...Object.keys(task.files).map(file=>({op:'read',file})),{op:'test',pass:false},{op:'write',file:'solution.ts'},{op:'test',pass:true}],
    toolMetrics:{elapsedMs:4,tools:[{name:'read',totalMs:1,maxMs:1,calls:1,timed:1,errors:0,incomplete:0,repeated:0}]}}
}

test('each arm implements once and charges all planning calls, regressions veto a net gain',async()=>{
  const tasks=codeTasks.slice(0,5)
  let writes=0
  const result=await compareDesigns(tasks,planner,async(task,plan)=>{
    writes++
    const paired=plan?.approach===b.approach
    return observation(task,paired||task.id===tasks[0].id)
  },true)
  expect(writes).toBe(30)
  expect(result.summary).toMatchObject([
    {mode:'direct',requests:50,tokens:1000,complete:2},
    {mode:'single',requests:60,tokens:1150,complete:2},
    {mode:'pair',requests:80,tokens:1450,complete:10},
  ])
  expect(result.qualityGain).toBe(true)
  const regression=await compareDesigns(tasks,planner,async(task,plan)=>
    observation(task,(plan?.approach===b.approach)!==(task.id===tasks[0].id)),true)
  expect(regression.regressions).toHaveLength(2)
  expect(regression.qualityGain).toBe(false)
  const replay=await compareDesigns(tasks,planner,async(task,plan)=>observation(task,plan?.approach===b.approach),false)
  expect(replay.qualityGain).toBe(false)
})

test('adaptive routing uses public complexity signals only and skips unnecessary planning',async()=>{
  const simple=codeTasks[0]
  const medium=projects.find(t=>t.id==='config-limit')!
  const hard=projects[0]
  expect(routeDesign(simple)).toEqual({route:'direct',reasons:[]})
  expect(routeDesign(medium)).toEqual({route:'single',reasons:['multiple-files']})
  expect(routeDesign(hard)).toEqual({route:'pair',reasons:['multiple-files','exceptions']})
  expect((await planDesign(simple,'adaptive',planner)).requests).toBe(0)
  expect((await planDesign(medium,'adaptive',planner)).requests).toBe(1)
  const clear=await planDesign(hard,'adaptive',planner)
  expect(clear.requests).toBe(3)
  expect(clear.trial).toBeUndefined()
  const same=await planDesign(hard,'adaptive',async()=>({files:a}))
  expect(same.requests).toBe(2)
  expect(same.trial).toBeUndefined()
})

const closePlanner:Planner=async(t,s,i)=>{
  if (i<2) return planner(t,s,i)
  if (i===2) return {files:{first:strong,second:{...strong,contract:3}},usage}
  const {plan}=JSON.parse(t.prompt)
  expect(plan.approach).toBe(i===3?a.approach:b.approach)
  expect(Object.keys(t).sort()).toEqual(['example','files','prompt'])
  return {files:{source:i===3?'function solve(x){return x}':'function solve(x){return x*5}'},usage}
}

test('a four-point gap runs both prototypes, charges both and never exposes hidden checks',async()=>{
  const task:Task={...projects[0],publicProbes:[[3,15],[null,4,'maxToolCalls@1']]}
  const result=await planDesign(task,'adaptive',closePlanner,false,async(files,inputs)=>{
    expect(inputs).toEqual([0,3])
    const factor=files['prototype.js'].includes('*5')?5:1
    return inputs.map(x=>({kind:'value',value:Number(x)*factor}))
  })
  expect(result).toMatchObject({requests:5,tokens:75,trial:{before:'A',checks:2,A:1,B:2},selected:'B'})
  expect(JSON.stringify(result)).not.toContain('function solve')
  const tie=await planDesign(projects[0],'adaptive',closePlanner,true,async()=>[{kind:'value',value:0}])
  expect(tie.selected).toBe('B')
  expect(tie.trial?.before).toBe('B')
})

test('invalid prototypes and missing isolated results cannot authorize implementation',async()=>{
  const task=projects[0]
  await expect(planDesign(task,'adaptive',closePlanner)).rejects.toThrow('grader')
  await expect(planDesign(task,'adaptive',closePlanner,false,async()=>[])).rejects.toThrow('Incomplete')
  for(const source of ['', 'x'.repeat(1025)]){
    await expect(planDesign(task,'adaptive',async(t,s,i)=>i<3?closePlanner(t,s,i):
      {files:{source}},false,async()=>[{kind:'invalid'}])).rejects.toThrow('Invalid prototype')
  }
})

test('adaptive totals compare matched tasks, flag regressions and never promote replay',async()=>{
  const tasks=[codeTasks[0],...projects.slice(0,4)]
  const report=await compareDesigns(tasks,planner,async(task,plan)=>
    observation(task,plan?.approach===b.approach),false,async()=>{throw Error('unexpected probe')})
  expect(report.summary.map(s=>s.trials)).toEqual([10,10,10,10])
  expect(report.adaptiveResult).toMatchObject({routes:{direct:2,single:2,pair:6},trials:0,efficient:false})
  expect(report.adaptiveResult?.regressions).toHaveLength(4)
})
