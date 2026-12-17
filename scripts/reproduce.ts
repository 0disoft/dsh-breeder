import {sessionTask,type Virtual} from '../src/virtual'
import {matches} from '../src/graders'
import {importCases} from '../src/observations'
import {preservesOriginal,type Grade} from '../src/workflow-run'

export async function reproduce(root:string,key:string,id:string,source:Pick<Virtual,"prompt"|"files"|"answer"|"example"|"publicProbes"|"checks">,grade:Grade,approval?:string){
  const name='failure-'+id
  const row:Virtual={...source,schema:4,task:name,family:name,split:'holdout'}
  const task=sessionTask(row)
  const [actual]=await grade(task.files,[task.example[0]])
  if(!actual || actual.kind==='invalid' || matches(task.example,actual,[])) throw Error('실패 코드에서 재현 가능한 오답이나 예외가 필요합니다.')
  const checks=[task.example,...(task.publicProbes??[]),...task.checks]
  if(!await preservesOriginal(task.files,checks,grade)) throw Error('기존 동작과 보존 기대값이 다릅니다: '+task.id)
  const results=await grade(task.answer,checks.map(c=>c[0]))
  const changes=Object.keys(task.files).filter(k=>task.files[k]!==task.answer[k]).map(file=>({op:'write',file}))
  if(checks.some((c,i)=>!results[i]||!matches(c,results[i],changes))) throw Error('수정 코드가 재현 입력 또는 추가 검사를 통과하지 못했습니다.')
  return {actual,...importCases(root,key,[row],approval)}
}
