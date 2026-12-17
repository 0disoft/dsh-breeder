import {test,expect} from 'bun:test'
import {review,score,selectGate,scoreFamilies} from '../scripts/hard-adaptive'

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
  expect(candidates).toHaveLength(51)
  expect(candidates.filter(c=>!c.gate.evidenceOnly)).toHaveLength(50)
  expect(candidates.filter(c=>c.gate.probes)).toHaveLength(25)
  expect(gate.probes).toBeTrue()
  expect(score(rows,gate)).toMatchObject({passed:2,tokens:170,reviews:1})
  expect(score(rows,legacyGate)).toMatchObject({passed:1,tokens:100,reviews:0})
  expect(()=>review(short,gate)).toThrow('Missing public probe')
  if(gate.evidenceOnly) throw Error('Expected threshold gate')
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

test('screening resolves discovery ties and preserves a cheaper second policy',()=>{
  const short={failed:false,length:20,branches:0}
  const base={passed:true,tokens:10,cost:0}
  const full={passed:true,tokens:100,cost:0}
  const clean={signals:short,flagged:false,base,full}
  const recovered={...clean,flagged:true,base:{...base,passed:false}}
  const chosen=selectGate([clean],[recovered])
  expect(chosen.ties).toBe(51)
  expect(chosen.gate.probes).toBeTrue()
  expect(chosen.legacyGate.probes).toBeUndefined()
  expect(chosen.economyGate.probes).toBeUndefined()
  expect(score([clean,recovered],chosen.gate).passed).toBe(2)
  expect(score([clean,recovered],chosen.economyGate).tokens).toBe(20)
  expect(selectGate([recovered],[{...clean,flagged:true,full:{...full,passed:false}}]).gate.probes).toBeTrue()
})

test('economy avoids zero-success candidates and handles all failures',()=>{
  const base={passed:false,tokens:10,cost:0}
  const row={signals:{failed:false,length:30,branches:1},flagged:true,base,full:{...base,passed:true,tokens:100}}
  expect(selectGate([row]).economyGate.probes).toBeTrue()
  const failed=selectGate([{...row,full:base}])
  expect(failed.economyGate).toEqual(failed.gate)
})

test('evidence alone can win and ignores length and heuristic failures',()=>{
  const base={passed:true,tokens:10,cost:0}
  const full={...base,tokens:100}
  const row={signals:{...signals,failed:true},flagged:false,base,full}
  const selection=selectGate([row])
  expect(selection.gate).toEqual({evidenceOnly:true})
  expect(selection.legacyGate.evidenceOnly).toBeUndefined()
  expect(score([row],selection.gate).tokens).toBe(10)
  expect(review(signals,selection.gate,true)).toBeTrue()
  expect(()=>review(signals,selection.gate)).toThrow('Missing')
})

test('balanced selection allows exactly two points but never rounds up',()=>{
  const base={passed:true,tokens:10,cost:0}
  const clean={signals:{failed:false,length:10,branches:0},flagged:false,base,full:{...base,tokens:100}}
  const repair={...clean,flagged:true,base:{...base,passed:false}}
  for(const n of [28,49,50]){
    const rows=[repair,...Array.from({length:n-1},()=>clean)]
    const {balancedGate}=selectGate(rows.slice(0,-1),rows.slice(-1))
    expect(score(rows,balancedGate).reviews).toBe(n===50?0:1)
  }
})

test('family rules selected from training route unseen tasks and fall back to global balance',()=>{
  const base={passed:true,tokens:10,cost:0}
  const clean={signals:{failed:false,length:10,branches:0},flagged:true,base,full:{...base,tokens:100}}
  const repair={...clean,base:{...base,passed:false}}
  const selection=selectGate([{...clean,id:'unicode-runs'},{...repair,id:'reach-zero'}])
  expect(selection.families.text).not.toEqual(selection.families.graph)
  const rows=['pal-cut','cycle-members','unknown'].map(id=>({...clean,id}))
  expect(scoreFamilies(rows,selection)).toMatchObject({reviews:2,tokens:210,passed:3})
})
