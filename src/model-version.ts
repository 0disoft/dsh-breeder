import type {Solve} from './workflow-run'
export class ModelChange extends Error {}
export function trackModel(role:string,seen:Record<string,string>,solve:Solve):Solve {
  return async (...args)=>{
    const output=await solve(...args)
    if(!output.model||seen[role] && seen[role]!==output.model) throw new ModelChange('응답 모델 변경 · 새 과제로 재검증하세요.')
    seen[role]=output.model
    return output
  }
}
