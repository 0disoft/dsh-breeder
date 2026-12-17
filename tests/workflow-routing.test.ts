import {test,expect} from 'bun:test'
import {routeWorkflow,recommend} from '../src/workflow-routing'
import {projectKey} from '../src/project-state'

test('pick the most specific active workflow, then general type, then project',()=>{
  const key=projectKey('.')
  const prompt='입력 검증 오류 수정'
  const active=new Set([key,projectKey('.','bugfix'),projectKey('.','bugfix:validation')])
  for(const scope of ['bugfix:validation','bugfix','project']){
    const choice=routeWorkflow(key,prompt,k=>active.has(k))
    expect(choice.scope).toBe(scope)
    active.delete(choice.key)
  }
  expect(()=>routeWorkflow(key,prompt,()=>false)).toThrow()
  expect(routeWorkflow(key,'설명해줘',()=>true).key).toBe(key)
})

test('compare two windows only after ten executions and ignore account pricing',()=>{
  const rows=Array.from({length:10},(_,i)=>({at:i,task:String(i),passed:i!==9,tokens:i<5?100:130,cost:i<5?1:2}))
  expect(recommend(rows.slice(1),false)).toEqual([])
  expect(recommend(rows,false)).toHaveLength(3)
  expect(recommend(rows,true)).toHaveLength(2)
  expect(recommend(rows.map(r=>({...r,passed:true,tokens:0,cost:0})),false)).toEqual([])
})
