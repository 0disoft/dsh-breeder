import {test,expect} from 'bun:test'
import {diagnose} from '../scripts/hard-service'
import {client} from '../src/arena'
import {Spending} from '../src/spending'

const api={model:'deepseek-flash',requests:500,cost:1.8}
test('Hard v1 approval binds the suite, budget and dataset before execution',async()=>{
  const preview=await diagnose('.', 'project','hard',api)
  if(!preview.plan) throw Error('Missing preview')
  expect(preview.plan.deployable).toBe(false)
  expect(preview.plan.holdout).toBe(30)
  expect(preview.plan.repeats).toBe(2)
  await expect(diagnose('.','project','adaptive',api,preview.signature)).rejects.toThrow('승인')
  await expect(diagnose('.','project','hard',{...api,cost:2},preview.signature)).rejects.toThrow('승인')
})

test('account diagnostics accept Flash with no dollar cap and reject incompatible routes',async()=>{
  const account={model:'deepseek-v4.1-flash-1214',account:true,requests:444}
  const preview=await diagnose('.','project','adaptive',account)
  if(!preview.plan) throw Error('Missing preview')
  expect(preview.plan.repeats).toBe(4)
  expect(preview.plan.model).toBe(account.model)
  for(const config of [{...account,cost:1},{...account,model:'other'},{...api,cost:0},{...api,requests:0}]){
    await expect(diagnose('.','project','hard',config)).rejects.toThrow('Flash')
  }
})

test('worker and optimizer share the Hard v1 request cap',async()=>{
  const old=process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY='fixture'
  try {
    const model={provider:'deepseek' as const,model:api.model,inputPrice:0.3,outputPrice:1.2}
    const spend=new Spending({requests:1})
    const send=Object.assign(async (_url:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    if(String(_url)==='https://api.deepseek.com/models') return Response.json({data:[{id:'deepseek-flash',name:'DeepSeek-V4.1-Flash',badge:{text:'1214'}}]})
      const body=JSON.parse(String(init?.body))
      expect(body.thinking.type).toBe('disabled')
      expect(body.messages[0].content).toContain('rule.js')
      return Response.json({model:model.model,usage:{prompt_tokens:100,completion_tokens:10},choices:[{message:{content:'{}'}}]})
    },{preconnect:fetch.preconnect})
    const task={prompt:'test',files:{},example:[null,null] as [null,null]}
    await client(model,spend,send,false,true)(task,'',0)
    await expect(client(model,spend,send,true,true)(task,'',0)).rejects.toThrow('limit')
    expect(spend.tokens).toBe(110)
  } finally {
    if(old===undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY=old
  }
})

test('adaptive approval checks the shared draft and repair request range before calling a model',async()=>{
  await expect(diagnose('.','project','adaptive',{...api,requests:353})).rejects.toThrow('354')
  const preview=await diagnose('.','project','adaptive',{...api,requests:354})
  expect(preview.plan?.execution.counts).toEqual({discovery:8,screen:4,holdout:30})
  expect(preview.plan?.execution.budget).toEqual({pools:1,requests:354,usd:1.8,range:{minimum:354,maximum:530}})
  const hard=await diagnose('.','project','hard',api)
  expect(hard.plan?.execution.budget.requests).toBe(500)
})
