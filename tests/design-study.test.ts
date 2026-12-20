import {expect,test} from 'bun:test'
import {compareDesigns,planDesign,type Planner} from '../src/design-study'
import {codeTasks} from '../src/code-tasks'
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
    events:[{op:'read',file:'solution.ts'},{op:'test',pass:false},{op:'write',file:'solution.ts'},{op:'test',pass:true}],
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
