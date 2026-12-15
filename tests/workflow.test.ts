import { test,expect } from 'bun:test'
import { compile,executeFlow,single } from '../src/workflow'
import { strategies } from '../src/strategy'

test('workflow import preserves instructions and rejects cycles or disconnected nodes',async ()=>{
  const flow = single('full')
  expect(flow.nodes[0].instruction).toBe(strategies.full)
  expect((await executeFlow(flow,async ()=>({files:{}}))).hash).toBe(compile(flow))
  flow.nodes.push({kind:'test',from:[1]})
  expect(()=>compile(flow)).toThrow()
  flow.nodes[1]={kind:'solve',from:[]}
  expect(()=>compile(flow)).toThrow()
})
