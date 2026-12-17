import {test,expect} from 'bun:test'
import {materialize,searchFlows,type Selection} from '../src/workflow-search'
import {compile,type Workflow} from '../src/workflow'
import {trial} from '../src/workflow-run'
import {projects} from '../src/code-tasks'

test('conditional review is persisted and skipped only after a public pass',async()=>{
  const task=projects[0]
  const flow=materialize({prompts:[''],review:true,routes:[{start:'solve',steps:['review'],when:'failure'}]})
  expect(compile(JSON.parse(JSON.stringify(flow)))).toBe(compile(flow))
  expect(compile(flow)).not.toBe(compile(materialize({prompts:[''],review:true})))
  for(const passed of [true,false]){
    let calls=0
    const run=await trial(flow,task,async()=>{
      calls++
      return {files:task.answer}
    },async(_,inputs)=>inputs.map(()=>passed?{kind:'value',value:task.example[1]}:{kind:'invalid'}))
    expect(calls).toBe(passed?1:2)
    expect(run.diagnostics[passed?'reviewSkipped':'reviewRequested']).toBe(1)
  }
  expect(()=>materialize({prompts:[''],review:false,routes:[{start:'solve',steps:[],when:'failure'}]})).toThrow()
})

test('search selects by discovery quality, tolerance or floor and rejects impossible goals',async()=>{
  const score=async(flow:Workflow)=>flow.nodes.some(n=>n.kind==='review')?{passed:9,cost:5}:{passed:8,cost:1}
  const run=(policy:Selection)=>searchFlows(score,4,undefined,undefined,policy,10)
  const quality=await run({mode:'quality'})
  expect(quality.winner.score.passed).toBe(9)
  expect(quality.history.some(h=>h.genome.routes?.some(r=>r.when==='evidence'))).toBe(true)
  expect((await run({mode:'balanced',percent:10})).winner.score.cost).toBe(1)
  expect((await run({mode:'balanced',percent:9})).winner.score.cost).toBe(5)
  expect((await run({mode:'economy',percent:80})).winner.score.cost).toBe(1)
  await expect(run({mode:'economy',percent:91})).rejects.toThrow('품질 하한')
  await expect(run({mode:'balanced',percent:-1})).rejects.toThrow('백분율')
})
