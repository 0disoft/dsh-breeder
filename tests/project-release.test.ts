import {test,expect,spyOn} from 'bun:test'
import {mkdirSync,readdirSync,rmdirSync,unlinkSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {projectPolicy} from '../scripts/project-policy'
import {projectRelease,releaseSummary,revalidate} from '../scripts/project-release'
import {rollout} from '../scripts/rollout'
import {single,fingerprint} from '../src/workflow'
import type {Virtual} from '../src/virtual'

function task(i:number,split:Virtual['split']='holdout'):Virtual{
  const name='file'+i+'.txt'
  return {schema:4,task:'edit-'+i,family:'family-'+i,split,prompt:'Edit '+String.fromCharCode(65+i),
    files:{[name]:'start '+String.fromCharCode(65+i)},answer:{[name]:'done'},
    example:[name,'done'],checks:[[name,'don','contains@1']]}
}
test('project release rejects ties, insufficient gains and paired regressions',()=>{
  const ok={passed:true,tokens:12,cost:0}
  const bad={...ok,passed:false}
  const rows=Array.from({length:8},(_,i)=>({task:String(i),baseline:i<4?bad:ok,candidate:ok}))
  expect(releaseSummary(rows).eligible).toBeFalse()
  rows[4].baseline=bad
  expect(releaseSummary(rows).eligible).toBeTrue()
  rows[7].candidate=bad
  expect(releaseSummary(rows).eligible).toBeFalse()
})

test('project revalidation, staged activation, comparison, rollback and model drift',async()=>{
  const root=mkdtempSync(join(tmpdir(),'project-release-'))
  const key='project'
  const legacy=single('boundary')
  const config={model:'deepseek-flash',cost:1,requests:40}
  const fresh=Array.from({length:8},(_,i)=>task(i+3))
  let model='deepseek-flash'
  let promptTokens=10
  const previous=process.env.DEEPSEEK_API_KEY
  const mock=spyOn(globalThis,'fetch').mockImplementation(Object.assign(async(_url:Parameters<typeof fetch>[0],init?:Parameters<typeof fetch>[1])=>{
    if(String(_url)==='https://api.deepseek.com/models') return Response.json({data:[{id:'deepseek-flash',name:'DeepSeek-V4.1-Flash',badge:{text:'1214'}}]})
    const {messages}=JSON.parse(String(init?.body))
    const {files}=JSON.parse(messages[1].content)
    const content=JSON.stringify({[Object.keys(files)[0]]:messages[0].content.includes('boundary values')?'bad':'done'})
    return Response.json({model,choices:[{message:{content}}],usage:{prompt_tokens:promptTokens,completion_tokens:5}})
  },{preconnect:fetch.preconnect}))
  process.env.DEEPSEEK_API_KEY='fixture'
  try{
    const train=[task(0,'discovery'),task(1,'screen'),task(2)]
    const preview=await projectPolicy(root,key,train,config)
    const trained=await projectPolicy(root,key,train,config,preview.signature,true)
    if(!trained.id) throw Error('Missing package')
    const id=trained.id
    await expect(revalidate(root,key,legacy,id,[task(2),...fresh],config)).rejects.toThrow('중복')
    const check=await revalidate(root,key,legacy,id,fresh,config)
    await expect(revalidate(root,key,legacy,id,fresh,config,check.signature,false)).rejects.toThrow('승인')
    await expect(revalidate(root,key,legacy,id,[task(12),...fresh],config,check.signature,true)).rejects.toThrow('승인')
    const firstLock='holdout-'+fingerprint(fresh[0].task)+'.lock'
    const lockPath=join(root,firstLock)
    await expect(revalidate(root,key,legacy,id,fresh,config,check.signature,true,()=>{
      unlinkSync(lockPath)
      mkdirSync(lockPath)
      throw Error('interrupted trial')
    })).rejects.toThrow(/잠금 해제 실패.*interrupted trial/)
    expect(readdirSync(root).filter(name=>name.endsWith('.lock'))).toEqual([firstLock])
    rmdirSync(lockPath)
    const before=readdirSync(root).sort()
    let receipt=''
    await expect(revalidate(root,key,legacy,id,fresh,config,check.signature,true,(_,step)=>{
      if(step!=='완료') return
      receipt=join(root,readFileSync(lockPath,'utf8')+'.release')
      writeFileSync(receipt,'existing',{flag:'wx'})
    })).rejects.toThrow('EEXIST')
    expect(readFileSync(receipt,'utf8')).toBe('existing')
    expect((await revalidate(root,key,legacy,id,fresh,config)).signature).toBe(check.signature)
    unlinkSync(receipt)
    expect(readdirSync(root).sort()).toEqual(before)
    const pending=revalidate(root,key,legacy,id,fresh,config,check.signature,true)
    const overlap=[task(12),...fresh.slice(1)]
    const other=await revalidate(root,key,legacy,id,overlap,config)
    await expect(revalidate(root,key,legacy,id,overlap,config,other.signature,true)).rejects.toThrow('unused tasks')
    const result=await pending
    await expect(revalidate(root,key,legacy,id,overlap,config,other.signature,true)).rejects.toThrow('중복')
    if(!result.id) throw Error('Missing release')
    const run=result.id
    await expect(revalidate(root,key,legacy,id,fresh,config)).rejects.toThrow('중복')
    expect(projectRelease(root,key,run,legacy).summary.wins).toBe(8)
    expect(()=>projectRelease(root,key,run,single('baseline'))).toThrow()
    const deploy=async()=>{
      const plan=await rollout(root,key,legacy,'deploy',run)
      if(typeof plan==='string'||!('signature' in plan)) throw Error('Missing approval')
      return rollout(root,key,legacy,'deploy',run,plan.signature)
    }
    const execute=async(action:string,row:Virtual)=>{
      const plan=await rollout(root,key,legacy,action,'',undefined,undefined,row)
      if(typeof plan==='string'||!('signature' in plan)) throw Error('Missing task approval')
      return rollout(root,key,legacy,action,'',plan.signature,'--approve-sources',row)
    }
    expect(await deploy()).toEqual({percent:5})
    await expect(deploy()).rejects.toThrow('five')
    expect(await execute('compare',task(15))).toMatchObject({candidate:{passed:true},baseline:{passed:false}})
    const deployment=join(root,'deployment.json')
    const active=readFileSync(deployment,'utf8')
    const atBucket=(bucket:number)=>{
      for(let n=0;n<10000;n++){
        const name='boundary-'+n
        if(parseInt(fingerprint([run,name]).slice(0,8),16)%100===bucket)
          return {...task(18),task:name}
      }
      throw Error('Missing rollout boundary fixture')
    }
    const outside=atBucket(5)
    expect(await execute('run',outside)).toMatchObject({
      candidate:false,passed:false,percent:5,artifact:{'file18.txt':'bad'}
    })
    expect(readFileSync(deployment,'utf8')).toBe(active)
    const inside=atBucket(4)
    const previewRun=await rollout(root,key,legacy,'run','',undefined,undefined,inside)
    if(typeof previewRun==='string'||!('signature' in previewRun)) throw Error('Missing task approval')
    expect(previewRun).toMatchObject({plan:{candidate:true,percent:5}})
    const previewCompare=await rollout(root,key,legacy,'compare','',undefined,undefined,inside)
    if(typeof previewCompare==='string'||!('signature' in previewCompare)) throw Error('Missing comparison approval')
    const originalStop=await rollout(root,key,legacy,'stop','')
    if(typeof originalStop==='string'||!('signature' in originalStop)) throw Error('Missing initial stop approval')
    await rollout(root,key,legacy,'rollback','')
    expect(JSON.parse(readFileSync(deployment,'utf8'))).toMatchObject({percent:0,history:[],samples:[]})
    const calls=mock.mock.calls.length
    await expect(rollout(root,key,legacy,'run','',previewRun.signature,'--approve-sources',inside))
      .rejects.toThrow('No active workflow')
    await expect(execute('compare',inside)).rejects.toThrow('No active workflow')
    expect(mock.mock.calls.length).toBe(calls)
    expect(await deploy()).toEqual({percent:5})
    await expect(rollout(root,key,legacy,'stop','',originalStop.signature)).rejects.toThrow('Review deployment again')
    const redeployed=readFileSync(deployment,'utf8')
    for(const [action,signature] of [['run',previewRun.signature],['compare',previewCompare.signature]] as const) {
      await expect(rollout(root,key,legacy,action,'',signature,'--approve-sources',inside))
        .rejects.toThrow('Confirm task and sources')
    }
    expect(mock.mock.calls.length).toBe(calls)
    expect(readFileSync(deployment,'utf8')).toBe(redeployed)
    promptTokens=15
    let i=0
    for(let j=0;j<5;j++){
      while(parseInt(fingerprint([run,'edit-'+i]).slice(0,8),16)%100>=5) i++
      expect(await execute('run',task(i++))).toMatchObject({candidate:true,passed:true})
    }
    const firstFive=readFileSync(deployment)
    // Five 20-token runs followed by four 26-token runs. Only input usage increases.
    promptTokens=21
    for(let bucket=0;bucket<4;bucket++){
      expect(await execute('run',atBucket(bucket))).toMatchObject({candidate:true,passed:true,percent:5})
    }
    const firstNine=readFileSync(deployment)
    promptTokens=20
    expect(await execute('run',inside)).toMatchObject({passed:true,percent:5,advice:[]})
    writeFileSync(deployment,firstNine)
    promptTokens=21
    expect(await execute('run',inside)).toMatchObject({passed:true,percent:0,recheck:true})
    const stopped=JSON.parse(readFileSync(deployment,'utf8'))
    expect(stopped.samples.map((sample:{tokens:number})=>sample.tokens)).toEqual([20,20,20,20,20,26,26,26,26,26])
    expect(stopped).toMatchObject({
      percent:0,blockedRuns:[run],recheck:{id:run,reason:'평균 토큰 30% 이상 증가'}
    })
    await expect(deploy()).rejects.toThrow('중단')
    writeFileSync(deployment,firstFive)
    promptTokens=15
    const promotion=await rollout(root,key,legacy,'deploy',run)
    if(typeof promotion==='string'||!('signature' in promotion)) throw Error('Missing promotion preview')
    expect(promotion).toMatchObject({plan:{percent:20}})
    const failingCandidate=()=>{
      while(parseInt(fingerprint([run,'edit-'+i]).slice(0,8),16)%100>=5) i++
      const row=task(i++)
      row.checks=[[Object.keys(row.files)[0],'missing','contains@1']]
      return row
    }
    expect(await execute('run',failingCandidate())).toMatchObject({candidate:true,passed:false,percent:5})
    const changed=readFileSync(deployment,'utf8')
    await expect(rollout(root,key,legacy,'deploy',run,promotion.signature)).rejects.toThrow('Review deployment again')
    expect(readFileSync(deployment,'utf8')).toBe(changed)
    expect(await deploy()).toEqual({percent:20})
    await expect(deploy()).rejects.toThrow('five')
    const promoted=readFileSync(deployment)
    const restore=await rollout(root,key,legacy,'previous','')
    if(typeof restore==='string'||!('signature' in restore)) throw Error('Missing restoration approval')
    expect(restore).toMatchObject({plan:{key,current:{id:run,percent:20},next:{id:run,percent:5}}})
    expect(readFileSync(deployment)).toEqual(promoted)
    const activeState=JSON.parse(promoted.toString())
    const callsBeforeRestore=mock.mock.calls.length
    const rejectedTargets = [
      {patch:{blockedRuns:[run]}, reason:'No eligible previous workflow'},
      {patch:{recheck:{id:run,reason:'suspended',at:1}}, reason:'No eligible previous workflow'},
      {patch:{graphHash:fingerprint('different graph')}, reason:'Changed workflow'},
      {patch:{evidence:fingerprint('different evidence')}, reason:'Changed workflow'},
      {patch:{projectSource:'different source'}, reason:'Changed workflow'},
    ]
    for (const {patch,reason} of rejectedTargets) {
      const snapshot=JSON.stringify({...activeState,previous:{...activeState.previous,...patch}})
      writeFileSync(deployment,snapshot)
      await expect(rollout(root,key,legacy,'previous','')).rejects.toThrow(reason)
      await expect(rollout(root,key,legacy,'previous','',restore.signature)).rejects.toThrow(reason)
      expect(readFileSync(deployment,'utf8')).toBe(snapshot)
    }
    writeFileSync(deployment,promoted)
    const receiptPath=join(root,run+'.release')
    const validReceipt=readFileSync(receiptPath)
    writeFileSync(receiptPath,'invalid')
    await expect(rollout(root,key,legacy,'previous','',restore.signature)).rejects.toThrow('재검증 미통과')
    expect(readFileSync(deployment)).toEqual(promoted)
    expect(mock.mock.calls.length).toBe(callsBeforeRestore)
    writeFileSync(receiptPath,validReceipt)
    const stop=await rollout(root,key,legacy,'stop','')
    if(typeof stop==='string'||!('signature' in stop)) throw Error('Missing stop approval')
    await expect(rollout(root,key,legacy,'previous','',stop.signature)).rejects.toThrow('Review deployment again')
    expect(await rollout(root,key,legacy,'previous','',restore.signature)).toEqual({percent:5})
    expect(await rollout(root,key,legacy,'run','',undefined,undefined,inside)).toMatchObject({plan:{percent:5,id:run}})
    await expect(rollout(root,key,legacy,'stop','',stop.signature)).rejects.toThrow('Review deployment again')
    expect(JSON.parse(readFileSync(deployment,'utf8')).percent).toBe(5)
    writeFileSync(deployment,promoted)
    const regression:Virtual={
      ...task(17),prompt:'Set the status to bad',answer:{'file17.txt':'bad'},
      example:['file17.txt','bad'],checks:[['file17.txt','bad','contains@1']]
    }
    expect(await execute('compare',regression)).toMatchObject({
      baseline:{passed:true},candidate:{passed:false},recheck:true
    })
    expect(JSON.parse(readFileSync(deployment,'utf8'))).toMatchObject({
      percent:0,blockedRuns:[run],recheck:{id:run,reason:'기존 공정 통과 · 정책 실패'}
    })
    await expect(deploy()).rejects.toThrow('중단')
    writeFileSync(deployment,promoted)
    expect(await execute('run',failingCandidate())).toMatchObject({candidate:true,passed:false,percent:0,recheck:true})
    expect(JSON.parse(readFileSync(deployment,'utf8')).recheck.reason).toBe('최근 5회 중 2회 실패')
    writeFileSync(deployment,promoted)
    model='changed'
    await expect(execute('compare',task(16))).rejects.toThrow('모델')
    const state=JSON.parse(readFileSync(join(root,'deployment.json'),'utf8'))
    expect(state.percent).toBe(0)
    expect(state.recheck.id).toBe(run)
    await expect(deploy()).rejects.toThrow('중단')
    writeFileSync(join(root,run+'.release'),'invalid')
    expect(()=>projectRelease(root,key,run,legacy)).toThrow()
  }finally{
    mock.mockRestore()
    if(previous===undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY=previous
    rmSync(root,{recursive:true,force:true})
  }
},60000)
