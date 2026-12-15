import { expect, test } from 'bun:test'
import { configure, assignment, summarize, monitor } from '../src/live'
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
  for (let i=0; i<59; i++) {
    const strategy = i < 30 ? live.control : live.candidate
    pref.outcomes.push({ ...pref.outcomes[0], strategy, group:String(i), comparison:live.id, deployment:live.deployment, id:String(i) })
    confirmOutcome(pref,String(i),i < 20 ? 'failure' : 'success')
  }
  expect(summarize(pref,live).ready).toBe(false)
  expect(() => configure(pref,state,'worker','route',live.id)).toThrow()
  pref.outcomes.push({ ...pref.outcomes.at(-1)!, group:'59', id:'59' })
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


test('fixed cohort excludes repeated turns, late sessions and uncertain small leads', () => {
  const { pref,live } = fixture()
  for (let i=0; i<60; i++) {
    const passed = i >= 3
    pref.outcomes.push({ ...pref.outcomes[0], source:'confirmed', passed, status:passed ? 'success':'failure',
      strategy:i < 30 ? live.control : live.candidate, group:String(i), comparison:live.id, deployment:live.deployment })
  }
  const result = summarize(pref,live)
  expect(result.ready).toBe(true)
  expect(result.interval!.lower).toBeLessThan(0)
  expect(result.eligible).toBe(false)
  pref.outcomes.push({ ...pref.outcomes[1],group:'extra' })
  expect(summarize(pref,live)).toEqual(result)
  for (const row of pref.outcomes.slice(31,61)) row.group = 'single'
  expect(summarize(pref,live).b.sessions).toBe(1)
  expect(summarize(pref,live).ready).toBe(false)
})

test('route health reports all five signals without pooling other models or auto rollback', () => {
  const { pref,live } = fixture()
  live.mode = 'route'
  for (let i=0;i<10;i++) {
    const base = { ...pref.outcomes[0], deployment:live.deployment, strategy:live.candidate, source:'confirmed' as const,
      tools:1, toolErrors:0, tokens:100, durationMs:100, passed:true, status:'success' as const }
    pref.outcomes.push({ ...base, comparison:live.id })
    pref.outcomes.push({ ...base, routed:live.id, tokens:130, durationMs:130, toolErrors:1, passed:false, status:'failure', reason:'error' })
    pref.outcomes.push({ ...base, routed:live.id, model:'other' })
  }
  const result = monitor(pref,live)
  expect(result.current.total).toBe(10)
  expect(result.alerts).toHaveLength(5)
  expect(live.mode).toBe('route')
})
