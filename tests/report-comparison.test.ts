import {test,expect} from 'bun:test'
import {conditions} from '../scripts/hard-adaptive'
import {compareReports} from '../src/report-comparison'
import {runPlan,runUsage,type Suite} from '../src/run-contract'
import {holdout} from '../src/hard-suite'

function report(suite:Suite='competition',account=false):Parameters<typeof compareReports>[0] {
  const execution=runPlan(suite,{holdout:holdout.slice(0,1),screen:[],discovery:[]},{requests:500,account},{worker:'flash'})
  const rows=[0,1].map(repeat=>({task:'a',arm:'E',repeat,passed:repeat===0,exhausted:false}))
  const usage=runUsage(execution,[])
  return {format:suite==='competition'?'breeder-review-v3':'breeder-diagnostic-v1',plan:{execution},
    usage,rows,result:{conditions:suite==='adaptive'?conditions([0,1,2,3].map(repeat=>({task:'a',repeat,checksHash:'same'})),'flash'):undefined,rows,count:4,conditional:{passed:3}},stages:{discovery:{...usage,tokens:10}}}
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

test('unchanged overall rate still exposes task regressions and recoveries',()=>{
  const a=report(),b=report()
  for(const item of [a,b]){
    item.plan.execution.counts.holdout=3
    item.rows=['a','b','c'].flatMap(task=>[0,1].map(repeat=>({
      task,repeat,arm:'E',exhausted:false,passed:task==='c'?repeat===Number(item===b):task===(item===a?'b':'a')
    })))
  }
  b.rows!.reverse()
  const diff=compareReports(a,b)
  expect(diff.rows[0].delta).toBe(0)
  expect(diff.tasks).toEqual({repeats:2,improved:1,regressed:1,unchanged:1,changes:[
    {task:'b',base:2,current:0,delta:-2},{task:'a',base:0,current:2,delta:2}
  ]})
  b.rows![0].task='other'
  expect(()=>compareReports(a,b)).toThrow()
})

test('adaptive comparison preserves legacy totals and verifies new trial details',()=>{
  const a=report('adaptive'),b=report('adaptive')
  const trials=[0,1,2,3].map(repeat=>({task:'a',repeat,passed:repeat!==3}))
  a.result!.conditionalTrials=trials
  expect(compareReports(a,b).tasks).toBeNull()
  b.result!.conditionalTrials=trials.map(row=>({...row,passed:true}))
  expect(()=>compareReports(a,b)).toThrow('합계')
  b.result!.conditional!.passed=4
  expect(compareReports(a,b).tasks?.changes).toEqual([{task:'a',base:3,current:4,delta:1}])
  b.result!.conditionalTrials[1].repeat=0
  expect(()=>compareReports(a,b)).toThrow('중복')
})

test('winner token totals include all repeats but exclude controls and incomplete tasks',()=>{
  const a=report(),b=report()
  for(const item of [a,b]){
    for(const row of item.rows!) row.steps=[{kind:'solve',usage:{inputTokens:10,outputTokens:item===a?5:2}},{kind:'test'}]
    item.rows!.push({...item.rows![0],arm:'A'})
  }
  const diff=compareReports(a,b)
  expect(diff.efficiency?.details).toEqual([{task:'a',base:30,current:24,delta:-6,baseWins:1,currentWins:1}])
  expect(diff.rows.find(row=>row.label==='선발 공정 E 토큰')?.delta).toBe(-6)
  b.rows![0].exhausted=true
  expect(compareReports(a,b).efficiency?.excluded).toBe(1)
  b.rows![0].exhausted=false
  b.rows![0].steps=[{kind:'solve'}]
  expect(compareReports(a,b).efficiency?.details).toEqual([])
  expect(compareReports(a,b).rows.some(row=>row.label==='선발 공정 E 토큰')).toBeFalse()
})

test('adaptive token comparison verifies totals and supports older trials',()=>{
  const a=report('adaptive'),b=report('adaptive')
  for(const item of [a,b]){
    item.result!.conditionalTrials=[0,1,2,3].map(repeat=>({task:'a',repeat,passed:repeat<3,tokens:10}))
    item.result!.conditional!.tokens=40
  }
  expect(compareReports(a,b).efficiency?.details[0].current).toBe(40)
  b.result!.conditional!.tokens=39
  expect(()=>compareReports(a,b)).toThrow('토큰 합계')
  delete b.result!.conditionalTrials![0].tokens
  expect(compareReports(a,b).efficiency?.excluded).toBe(1)
})

test('adaptive fingerprints distinguish probe differences, corruption and old reports',()=>{
  const a=report('adaptive'),b=report('adaptive')
  b.result!.conditions=conditions([{task:'a',repeat:0,checksHash:'different'}],'flash')
  expect(()=>compareReports(a,b)).toThrow('공개 검사')
  b.result!.conditions!.digest='changed'
  expect(()=>compareReports(a,b)).toThrow('승인 계획')
  delete b.result!.conditions
  delete b.plan.execution.evaluation
  expect(()=>compareReports(a,b)).toThrow('이전 기록')
  delete a.result!.conditions
  delete a.plan.execution.evaluation
  expect(compareReports(a,b).rows[0].delta).toBe(0)
})
