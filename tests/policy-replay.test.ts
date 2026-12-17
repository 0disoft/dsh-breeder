import {test,expect} from 'bun:test'
import {fingerprint} from '../src/workflow'
import {replay} from '../scripts/policy-replay'

type Report=Parameters<typeof replay>[0]
function seal(report:Report){
  report.signature=fingerprint(report.plan)
  report.replayHash=fingerprint([report.id,report.signature,report.search,report.result])
  return report
}
function fixture():Report{
  const gate={length:100,branches:5}
  const pairs=[0,1].map(repeat=>({
    id:'ring-gain',repeat,flagged:repeat===1,selected:repeat===0,
    signals:{failed:false,length:repeat?5:100,branches:0},
    base:{passed:repeat===1,tokens:10,cost:0.01},
    full:{passed:repeat===0,tokens:20,cost:0.02}
  }))
  return seal({id:'test',signature:'',plan:{suite:'adaptive',version:'3.2.0',
    execution:{mode:'api',repeats:2,manifests:[[],[],[{id:'ring-gain'}]]}},
    search:{gate,economyGate:{length:200,branches:10},balancedGate:gate,families:{numeric:{evidenceOnly:true}}},
    result:{count:2,pairs,conditionalTrials:[],conditional:{passed:2,tokens:30,reviews:1}}})
}

test('paired replay measures regressions, usage and family gates on identical drafts',()=>{
  const report=fixture()
  const before=JSON.stringify(report)
  const result=replay(report)
  expect(result.requests).toBe(0)
  expect(result.deployable).toBe(false)
  expect(result.scores).toHaveLength(7)
  const totals=(name:string)=>result.scores.find(s=>s.policy===name)?.totals
  expect(totals('quality')).toMatchObject({passed:2,tokens:30,regressed:0})
  expect(totals('family')).toMatchObject({passed:0,regressed:2})
  expect(totals('never')).toMatchObject({passed:1,tokens:20,usd:0.02})
  expect(totals('always')).toMatchObject({passed:1,tokens:40,reviews:2})
  expect(JSON.stringify(report)).toBe(before)
})

test('unobserved review paths are excluded, including missing original drafts from 3.1',()=>{
  const r=fixture()
  r.plan.policy='quality'
  const digest=fingerprint({})
  r.search.pack={policy:{},digest}
  r.result.conditionalTrials=r.result.pairs!.map(p=>({
    task:p.id,repeat:p.repeat,digest,signals:p.signals,selected:p.selected,reasons:p.flagged?['example']:[],
    base:p.base,...(p.selected?p.full!:p.base!)
  }))
  delete r.result.pairs
  const result=replay(seal(r))
  const always=result.scores.find(s=>s.policy==='always')!
  expect(always.totals).toBeNull()
  expect(always.missing).toEqual([{task:'ring-gain',repeat:1,review:true}])
  expect(result.scores.find(s=>s.policy==='never')?.totals?.passed).toBe(1)
  r.plan.version='3.1.0'
  delete r.result.conditionalTrials[0].base
  expect(replay(seal(r)).scores.find(s=>s.policy==='never')?.totals).toBeNull()
})

test('reject altered, duplicate and inconsistent records and omit unmeasured costs',()=>{
  const r=fixture()
  r.result.count=1
  expect(()=>replay(r)).toThrow('Changed replay evidence')
  r.result.count=2
  r.result.pairs![1].repeat=0
  expect(()=>replay(seal(r))).toThrow('identity')
  r.result.pairs![1].repeat=1
  r.result.conditional.passed=1
  expect(()=>replay(seal(r))).toThrow('totals')
  r.result.conditional.passed=2
  r.plan.execution.mode='offline'
  expect(replay(seal(r)).scores[0].totals).toMatchObject({tokens:null,usd:null})
  r.plan.version='3.0.0'
  expect(replay(seal(r),r.result.pairs).legacy).toBe(true)
})
