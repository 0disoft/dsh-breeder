import {test,expect} from 'bun:test'
import {compareReports} from '../src/report-comparison'
import {runPlan,runUsage,type Suite} from '../src/run-contract'
import {holdout} from '../src/hard-suite'

function report(suite:Suite='competition',account=false):Parameters<typeof compareReports>[0] {
  const execution=runPlan(suite,{holdout:holdout.slice(0,1),screen:[],discovery:[]},{requests:500,account},{worker:'flash'})
  const rows=[0,1].map(repeat=>({task:'a',arm:'E',repeat,passed:repeat===0,exhausted:false}))
  const usage=runUsage(execution,[])
  return {format:suite==='competition'?'breeder-review-v3':'breeder-diagnostic-v1',plan:{execution},
    usage,rows,result:{rows,count:4,conditional:{passed:3}},stages:{discovery:{...usage,tokens:10}}}
}
test('report comparison matches repeated trials by task and separates stage costs',()=>{
  const a=report(),b=report()
  b.rows!.reverse()[0].passed=true
  b.usage.tokens=42
  b.stages!.discovery!.tokens=7
  const result=compareReports(a,b)
  expect(result.rows.map(r=>r.delta)).toEqual([50,0,42,0,-3])
  b.stages!.restored=b.usage
  expect(compareReports(b,a).rows.map(r=>r.delta)).toEqual([-50,0,-42,0])
})
test('account and diagnostic comparisons use the correct winner without dollar estimates',()=>{
  const a=report('adaptive',true),b=report('adaptive',true)
  b.result!.conditional!.passed=4
  expect(compareReports(a,b).rows.map(r=>r.delta)).toEqual([25,0,0,0])
  const hard=report('hard')
  hard.result!.rows![0].exhausted=true
  expect(compareReports(hard,report('hard')).rows[0].delta).toBe(50)
})
test('comparison rejects mismatched, incomplete or ineligible results',()=>{
  const a=report()
  for(const b of [report('hard'),report('competition',true),{...a,format:'breeder-screening-v1'},
    {...a,rows:[a.rows![0],a.rows![0]]},{...a,rows:[]},{...a,resolved:{worker:'different'}}]){
    expect(()=>compareReports(a,b)).toThrow()
  }
  const changed=report()
  changed.plan.execution.dataset='changed'
  expect(()=>compareReports(a,changed)).toThrow()
  changed.plan.execution.mode='offline'
  expect(()=>compareReports(changed,changed)).toThrow()
})
