import {test,expect} from 'bun:test'
import {review,score} from '../scripts/hard-adaptive'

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
