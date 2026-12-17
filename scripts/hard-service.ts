import {policies,type Policy} from './hard-adaptive'
import {workflowContract} from '../src/versions'
import {runPlan,runUsage,stageUsage} from '../src/run-contract'
import {type Selection,validateSelection} from '../src/workflow-search'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {flash,hardEngine} from './hard-engine'
import {checkIsolation} from './harness-runner'
import {discovery,screen,holdout,adaptiveDiscovery,adaptiveScreen} from '../src/hard-suite'
import {fingerprint} from '../src/workflow'
import {Spending} from '../src/spending'
import type {Progress} from './race-job'
import {version} from '../package.json'

type Config={account?:boolean;model:string;requests:number;cost?:number}
export async function diagnose(root:string,key:string,suite:string,config?:Config,approval?:string,simulate=false,progress?:Progress,selection:Selection={mode:'quality'},policy?:Policy){
  validateSelection(selection)
  if(policy!==undefined && (suite!=='adaptive'||!policies.includes(policy))) throw Error('Invalid review policy')
  if(suite!=='hard' && suite!=='adaptive') throw Error('Unknown diagnostic')
  const account=config?.account===true
  const model=account?{...flash,provider:'deepseek-account' as const,model:config!.model,inputPrice:0,outputPrice:0}:flash
  if(config && (!Number.isSafeInteger(config.requests)||config.requests<1||
    (account?config.cost!==undefined||!/^[a-zA-Z0-9._-]*flash[a-zA-Z0-9._-]*$/i.test(config.model)||/pro/i.test(config.model):
      config.model!==flash.model||!Number.isFinite(config.cost)||!(config.cost!>0)))) throw Error('Flash 모델과 실행 상한을 확인하세요.')
  const worker=config?model.model:'fixture'
  const sets=suite==='adaptive'?{discovery:adaptiveDiscovery,screen:adaptiveScreen,holdout}:{discovery,screen,holdout}
  const execution=runPlan(suite,sets,config,{worker,optimizer:config?worker:undefined},false,policy)
  const {requests,range}=execution.budget
  if(range && requests<range.minimum) throw Error('조건부 검토 진단에는 최소 '+range.minimum+'회가 필요해요. 수정 포함 최대 '+range.maximum+'회입니다.')
  const plan={policy,api:3,contract:workflowContract,execution,version,key,suite,selection,config,simulate,offline:!config,dataset:execution.dataset,
    repeats:execution.repeats,holdout:holdout.length,model:config?model.model:'fixture',deployable:false}
  const signature=fingerprint(plan)
  if(config && !approval) return {plan,signature}
  if(config && approval!==signature) throw Error('진단 계획을 다시 승인하세요.')
  await checkIsolation()
  const id=randomUUID()
  const dir=join(root,id+'.diagnostic')
  const spend=new Spending({requests:config?.requests??1,...(account||!config?{}:
    {cost:config.cost,inputPrice:flash.inputPrice,outputPrice:flash.outputPrice})})
  const {stages,finish}=stageUsage(execution,[spend])
  const run=hardEngine(dir,model,spend,!config,simulate,progress,selection,finish)
  if(suite==='hard'){
    await run('search')
    await run('evaluate')
  }else await run('adaptive',policy)
  const search=await Bun.file(join(dir,'search.json')).json()
  const result=await Bun.file(join(dir,suite==='hard'?'evaluate.json':'result.json')).json()
  finish('holdout')
  const replayHash=suite==='adaptive'?fingerprint([id,signature,search,result]):undefined
  const report={replayHash,api:3,kind:'diagnostic',stages,usage:runUsage(execution,[spend]),format:'breeder-diagnostic-v1',id,plan,signature,search,result,spend}
  writeFileSync(join(root,id+'.json'),JSON.stringify(report),{flag:'wx',mode:0o600})
  return {id,scores:true}
}
