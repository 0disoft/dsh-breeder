import { expect, test } from 'bun:test'
import { configure, assignment, summarize } from '../src/live'
import { confirmOutcome, trend, type Preferences } from '../src/management'
import { digest, type State } from '../src/project-state'
import { strategies } from '../src/strategy'

function fixture() {
  const stack = (['full','boundary'] as const).map(id => ({ id, hash: digest(strategies[id]), evidence: 'test', approvedAt: 'test' }))
  const state: State = { key:'project', revision:2, stack }
  const pref: Preferences = { auto:true, mode:'observe', retention:30, outcomes:[{
    model:'worker', revision:2, strategy:'boundary', at:1, source:'session', status:'unknown', id:'turn',
  }] }
  configure(pref,state,'worker','start',undefined,25)
  return { state, pref, live: pref.comparisons![0] }
}

test('session split is stable, model-specific, consent gated and stops without changing approvals', () => {
  const { state, pref, live } = fixture()
  const choose = (session:string) => assignment(pref,state,session,'worker')?.strategy
  const seen = new Set<string>()
  for (let i = 0; i < 100; i++) {
    const session = 'private-session-' + i
    const strategy = choose(session)!
    expect(choose(session)).toBe(strategy)
    seen.add(strategy)
  }
  expect(seen.size).toBe(2)
  expect(JSON.stringify(pref)).not.toContain('private-session')
  expect(assignment(pref,state,'s')).toBeUndefined()
  expect(assignment(pref,state,'s','other')).toBeUndefined()
  expect(assignment({...pref,auto:false},state,'s','worker')).toBeUndefined()
  expect(assignment(pref,{...state,stack:state.stack.slice(1)},'s','worker')).toBeUndefined()
  expect(() => configure(pref,state,'worker','start',undefined,50)).toThrow()
  configure(pref,state,'worker','stop',live.id)
  expect(choose('s')).toBeUndefined()
  expect(state.stack).toHaveLength(2)
})

test('route requires confirmed outcomes from both groups and separate approval', () => {
  const { state, pref, live } = fixture()
  for (let i=0; i<20; i++) {
    const strategy = i < 10 ? live.control : live.candidate
    pref.outcomes.push({ ...pref.outcomes[0], strategy, comparison:live.id, deployment:live.deployment, id:String(i) })
    if (i < 19) confirmOutcome(pref,String(i),i === 0 ? 'failure' : 'success')
  }
  expect(summarize(pref,live).ready).toBe(false)
  expect(() => configure(pref,state,'worker','route',live.id)).toThrow()
  confirmOutcome(pref,'19','success')
  expect(summarize(pref,live).eligible).toBe(true)
  expect(live.mode).toBe('compare')
  configure(pref,state,'worker','route',live.id)
  expect(assignment(pref,state,'s','worker')?.strategy).toBe('full')
  expect(trend(pref,state,'worker').current.total).toBe(0)
  pref.outcomes.pop()
  expect(assignment(pref,state,'s','worker')).toBeUndefined()
})

test('failure labels are restricted and cannot include custom message text', () => {
  const { pref } = fixture()
  expect(() => confirmOutcome(pref,'turn','failure','private text')).toThrow()
  confirmOutcome(pref,'turn','failure','예외 처리 누락')
  expect(pref.outcomes[0].category).toBe('예외 처리 누락')
})
