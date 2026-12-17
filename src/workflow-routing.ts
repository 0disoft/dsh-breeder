import {classify} from './turns'
import {digest} from './project-state'

export function routeWorkflow(project:string,prompt:string,active:(key:string)=>boolean){
  const type=classify(prompt)
  const scopes=type?[...new Set([type,type.split(':')[0]])]:[]
  for(const scope of [...scopes,'']){
    const key=scope?digest(project+':'+scope):project
    if(active(key)) return {key,scope:scope||'project',inferred:type??'project'}
  }
  throw Error('해당 작업 유형과 프로젝트에 활성 배포가 없어요.')
}

export type Observation={passed:boolean;tokens:number;cost:number;at:number;task:string}
export function recommend(samples:Observation[],account:boolean){
  const reasons:string[]=[]
  if(samples.length<10) return reasons
  const prior=samples.slice(-10,-5),recent=samples.slice(-5)
  const wins=(rows:Observation[])=>rows.filter(r=>r.passed).length
  const total=(rows:Observation[],field:'tokens'|'cost')=>rows.reduce((sum,r)=>sum+r[field],0)
  if(wins(recent)<wins(prior)) reasons.push('최근 5건의 성공률 하락')
  if(total(prior,'tokens')>0 && total(recent,'tokens')*10>=total(prior,'tokens')*13)
    reasons.push('평균 토큰 30% 이상 증가')
  if(!account && total(prior,'cost')>0 && total(recent,'cost')*10>=total(prior,'cost')*13)
    reasons.push('평균 비용 30% 이상 증가')
  return reasons
}
