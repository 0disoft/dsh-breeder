import {test,expect} from 'bun:test'
import {routeWorkflow,recommend,assessDeployment} from '../src/workflow-routing'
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

test('deployment stops on recent failures and prioritizes project revalidation advice', () => {
  const pass = {at:1, task:'task', passed:true, tokens:10, cost:1}
  const fail = {...pass, passed:false}
  expect(assessDeployment([fail],fail,false,false).stop?.kind).toBe('failures')
  expect(assessDeployment([fail,pass,pass,pass,pass],fail,false,true).stop).toBeUndefined()
  const prior = [fail,...Array.from({length:8},()=>pass),fail]
  const project = assessDeployment(prior,fail,false,true)
  expect(project.samples).toEqual([...prior.slice(1),fail])
  expect(project.stop).toEqual({kind:'advice',reason:'최근 5건의 성공률 하락'})
  expect(assessDeployment(prior,fail,false,false).stop).toEqual({kind:'failures',reason:'최근 5회 중 2회 실패'})
})

test('compare two windows only after ten executions and ignore account pricing',()=>{
  const rows=Array.from({length:10},(_,i)=>({at:i,task:String(i),passed:i!==9,tokens:i<5?100:130,cost:i<5?1:2}))
  expect(recommend(rows.slice(1),false)).toEqual([])
  expect(recommend(rows,false)).toHaveLength(3)
  expect(recommend(rows,true)).toHaveLength(2)
  expect(recommend(rows.map(r=>({...r,passed:true,tokens:0,cost:0})),false)).toEqual([])
})
