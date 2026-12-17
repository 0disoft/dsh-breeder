import type {Model} from '../src/arena'
import {Spending} from '../src/spending'

export const flash:Model={provider:'deepseek',model:'deepseek-flash',inputPrice:0.3,outputPrice:1.2}
export type DiagnosticConfig={checkpoint?:boolean;account?:boolean;model:string;requests:number;cost?:number}
export function diagnosticModel(config?:DiagnosticConfig){
  const account=config?.account===true
  const model=account?{...flash,provider:'deepseek-account' as const,model:config!.model,inputPrice:0,outputPrice:0}:flash
  if(config && (!Number.isSafeInteger(config.requests)||config.requests<1||
    (account?config.cost!==undefined||!/^[a-zA-Z0-9._-]*flash[a-zA-Z0-9._-]*$/i.test(config.model)||/pro/i.test(config.model):
      config.model!==flash.model||!Number.isFinite(config.cost)||!(config.cost!>0)))) throw Error('Flash 모델과 실행 상한을 확인하세요.')
  return {account,model}
}

export function diagnosticSpending(config?:DiagnosticConfig){
  if(!config || config.account===true) return new Spending({requests:config?.requests??1})
  return new Spending({requests:config.requests,cost:config.cost,
    inputPrice:flash.inputPrice,outputPrice:flash.outputPrice})
}
