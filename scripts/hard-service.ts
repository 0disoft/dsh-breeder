import {policies,type Policy} from './hard-adaptive'
import {workflowContract} from '../src/versions'
import {runPlan,runUsage,stageUsage} from '../src/run-contract'
import {type Selection,validateSelection} from '../src/workflow-search'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {recovery} from './recovery'
import {readdirSync,existsSync,unlinkSync,renameSync,writeFileSync} from 'node:fs'
import {flash,hardEngine} from './hard-engine'
import {checkIsolation} from './harness-runner'
import {discovery,screen,holdout,adaptiveDiscovery,adaptiveScreen} from '../src/hard-suite'
import {fingerprint} from '../src/workflow'
import {Spending} from '../src/spending'
import type {Progress} from './race-job'
import {version} from '../package.json'

type Config={checkpoint?:boolean;account?:boolean;model:string;requests:number;cost?:number}
export function diagnosticModel(config?:Config){
  const account=config?.account===true
  const model=account?{...flash,provider:'deepseek-account' as const,model:config!.model,inputPrice:0,outputPrice:0}:flash
  if(config && (!Number.isSafeInteger(config.requests)||config.requests<1||
    (account?config.cost!==undefined||!/^[a-zA-Z0-9._-]*flash[a-zA-Z0-9._-]*$/i.test(config.model)||/pro/i.test(config.model):
      config.model!==flash.model||!Number.isFinite(config.cost)||!(config.cost!>0)))) throw Error('Flash 모델과 실행 상한을 확인하세요.')
  return {account,model}
}
export async function diagnose(root:string,key:string,suite:string,config?:Config,approval?:string,simulate=false,progress?:Progress,selection:Selection={mode:'quality'},policy?:Policy,resume?:string,generations=2){
  validateSelection(selection)
  if(suite!=='adaptive' && (resume||config?.checkpoint||generations!==2)) throw Error('조건부 검토에서만 재개할 수 있어요.')
  if(resume!==undefined && (config?.checkpoint!==true || !/^[a-f0-9-]{36}$/.test(resume))) throw Error('Invalid resume')
  if(config?.checkpoint!==undefined && typeof config.checkpoint!=='boolean') throw Error('Invalid checkpoint')
  if(policy!==undefined && (suite!=='adaptive'||!policies.includes(policy))) throw Error('Invalid review policy')
  if(suite!=='hard' && suite!=='adaptive') throw Error('Unknown diagnostic')
  const {account,model}=diagnosticModel(config)
  const worker=config?model.model:'fixture'
  const sets=suite==='adaptive'?{discovery:adaptiveDiscovery,screen:adaptiveScreen,holdout}:{discovery,screen,holdout}
  const execution=runPlan(suite,sets,config,{worker,optimizer:config?worker:undefined},false,policy,generations)
  const {requests,range}=execution.budget
  if(range && requests<range.minimum) throw Error('조건부 검토 진단에는 최소 '+range.minimum+'회가 필요해요. 수정 포함 최대 '+range.maximum+'회입니다.')
  const plan={generations,policy,api:3,contract:workflowContract,execution,version,key,suite,selection,config,simulate,offline:!config,dataset:execution.dataset,
    repeats:execution.repeats,holdout:holdout.length,model:config?model.model:'fixture',deployable:false}
  const signature=fingerprint(plan)
  const id=resume??randomUUID()
  const path=join(root,id+'.adaptive')
  const file=join(root,id+'.json')
  const dir=join(root,id+'.diagnostic')
  const authorization=resume?fingerprint([signature,resume]):signature
  if(resume && (!existsSync(path)||existsSync(file))) throw Error('No pending run')
  if(config && !approval) return {plan:{...plan,resume},signature:authorization}
  if(config && approval!==authorization) throw Error('진단 계획을 다시 승인하세요.')
  await checkIsolation()
  const prefix=id+'.adaptive.lock.'
  const ticket=prefix+process.pid+'.'+randomUUID()
  const lock=join(root,ticket)
  if(config?.checkpoint) writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
  try {
    if(config?.checkpoint){
      for(const name of readdirSync(root)){
        if(!name.startsWith(prefix)||name===ticket) continue
        const pid=Number(name.slice(prefix.length).split('.')[0])
        try {process.kill(pid,0)} catch(error){
          if(error instanceof Error && 'code' in error && error.code==='ESRCH') continue
          throw error
        }
        throw Error('이미 실행 중인 실험입니다.')
      }
    }
    if(resume && (!existsSync(path)||existsSync(file))) throw Error('No pending run')
    const recover=config?.checkpoint?recovery(path,signature,{
      model:config.model,account,policy,generations,requests:config.requests,cost:config.cost
    }):undefined
    const spend=new Spending({requests:config?.requests??1,...(account||!config?{}:
      {cost:config.cost,inputPrice:flash.inputPrice,outputPrice:flash.outputPrice})})
    const run=hardEngine(dir,model,spend,!config,simulate,progress,selection,stage=>finish(stage),
      {recover,rounds:generations,resume:!!resume})
    const {stages,finish}=stageUsage(execution,[spend])
    if(suite==='hard'){
      await run('search')
      await run('evaluate')
    }else await run('adaptive',policy)
    const search=await Bun.file(join(dir,'search.json')).json()
    const result=await Bun.file(join(dir,suite==='hard'?'evaluate.json':'result.json')).json()
    finish('holdout')
    const replayHash=suite==='adaptive'?fingerprint([id,signature,search,result]):undefined
    const report={resumed:!!resume,replayHash,api:3,kind:'diagnostic',stages,usage:runUsage(execution,[spend]),format:'breeder-diagnostic-v1',id,plan,signature,search,result,spend}
    writeFileSync(file+'.tmp',JSON.stringify(report),{mode:0o600})
    renameSync(file+'.tmp',file)
    if(recover && existsSync(path)) unlinkSync(path)
    return {id,scores:true}
  } finally {
    if(config?.checkpoint) unlinkSync(lock)
  }
}
