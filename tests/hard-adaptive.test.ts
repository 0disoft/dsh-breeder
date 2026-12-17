import {test,expect} from 'bun:test'
import {review,score,selectGate} from '../scripts/hard-adaptive'

const gate={length:350,branches:15}
const signals={failed:false,length:349,branches:14}

test('review starts at either threshold or a failed public check',()=>{
  expect(review(signals,gate)).toBe(false)
  expect(review({...signals,length:350},gate)).toBe(true)
  expect(review({...signals,branches:15},gate)).toBe(true)
  expect(review({...signals,failed:true},gate)).toBe(true)
})

test('routing cannot use private outcomes to choose the better answer',()=>{
  const base={passed:false,tokens:50,cost:0.01}
  const full={passed:true,tokens:120,cost:0.02}
  const rows=[
    {id:'x',repeat:0,signals,selected:false,base,full},
    {id:'x',repeat:1,signals:{...signals,failed:true},selected:true,
      base:{...base,passed:true},full:{...full,passed:false}}
  ]
  expect(score(rows,gate)).toEqual({gate,passed:0,reviews:1,tokens:170,cost:0.03})
  expect(score(rows,false).tokens).toBe(100)
  expect(score(rows).tokens).toBe(240)
})

test('public diagnostics improve selection without reviewing a clean draft',()=>{
  const base={passed:false,tokens:50,cost:0.01}
  const full={passed:true,tokens:120,cost:0.02}
  const short={failed:false,length:30,branches:1}
  const rows=[
    {signals:short,flagged:true,base,full},
    {signals:short,flagged:false,base:{...base,passed:true},full}
  ]
  const {gate,legacyGate,candidates}=selectGate(rows)
  expect(candidates).toHaveLength(50)
  expect(candidates.filter(c=>c.gate.probes)).toHaveLength(25)
  expect(gate.probes).toBeTrue()
  expect(score(rows,gate)).toMatchObject({passed:2,tokens:170,reviews:1})
  expect(score(rows,legacyGate)).toMatchObject({passed:1,tokens:100,reviews:0})
  expect(()=>review(short,gate)).toThrow('Missing public probe')
  expect(review({...short,length:gate.length},gate,false)).toBeTrue()
  expect(review({...short,failed:true},gate,false)).toBeTrue()
})

test('selection prefers cheaper equal-quality routes and keeps the legacy gate on exact ties',()=>{
  const base={passed:true,tokens:50,cost:0.01}
  const full={passed:true,tokens:120,cost:0.02}
  for(const flagged of [true,false]){
    const rows=[{signals,flagged,base,full}]
    const {gate,legacyGate}=selectGate(rows)
    expect(gate).toEqual(legacyGate)
    expect(score(rows,gate).tokens).toBe(50)
  }
  expect(()=>selectGate([])).toThrow('Missing review samples')
})
