import {test,expect} from 'bun:test'
import {searchFlows,dominated,type Genome,type Selection} from '../src/workflow-search'
import {routes} from '../src/workflow-plan'

const seed:Genome={prompts:['trace'],review:false,routes:[{start:'inspect',steps:['repair']}]}
const other:Genome={prompts:['judge'],review:true,routes:[{start:'specify',steps:['review'],when:'evidence'}]}

test('crossover inherits whole paths within the existing candidate limit',async()=>{
  const run=await searchFlows(async flow=>{
    const multi=flow.nodes.filter(n=>n.kind==='test').length===2
    return {passed:multi?3:flow.nodes[0].instruction==='judge'?2:1,cost:multi?3:flow.nodes[0].instruction==='judge'?2:1}
  },3,seed,async()=>other)
  expect(run.history).toHaveLength(3)
  const child=run.history[2]
  expect(child.inheritance).toHaveLength(2)
  expect(new Set(child.inheritance?.map(s=>s.parent)).size).toBe(2)
  for(const [i,source] of child.inheritance!.entries()){
    const parent=run.history.find(h=>h.hash===source.parent)!.genome
    expect(child.genome.prompts[i]).toBe(parent.prompts[source.branch])
    expect(routes(child.genome)[i]).toEqual(routes(parent)[source.branch])
  }
  expect(run.winner.hash).toBe(child.hash)
  expect(new Set(run.history.map(h=>h.hash)).size).toBe(3)
})

test('quality and balance preserve original successes while economy respects the cost floor',async()=>{
  const run=(selection:Selection)=>searchFlows(async flow=>flow.nodes[0].instruction==='trace'?
    {passed:8,cost:4,regressions:0}:{passed:8,cost:2,regressions:1},2,seed,async()=>other,selection,10)
  const quality=await run({mode:'quality'})
  expect(quality.frontier).toHaveLength(2)
  expect(quality.winner.score.regressions).toBe(0)
  expect((await run({mode:'balanced',percent:2})).winner.score.regressions).toBe(0)
  expect((await run({mode:'economy',percent:80})).winner.score.cost).toBe(2)
  const prior=[{passed:9,cost:1,regressions:1}]
  expect(dominated(3,9,2,2,prior,0)).toBe(false)
  expect(dominated(3,9,2,2,prior,1)).toBe(true)
})

test('a dominated parent cannot contribute to crossover',async()=>{
  const run=await searchFlows(async flow=>({passed:flow.nodes[0].instruction==='trace'?2:1,cost:1}),3,seed,async()=>other)
  expect(run.history).toHaveLength(3)
  expect(run.history[2].inheritance).toBeUndefined()
})
