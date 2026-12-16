import {sandbox} from './project-sandbox'
import {grade} from './harness-runner'
import {trial} from '../src/workflow-run'
import {single,fingerprint,type Files} from '../src/workflow'
import {sessionTask,type Virtual} from '../src/virtual'

type Evidence={adapter:string;hash:string;passed:boolean|null;ms:number|null;deployable:false}
type Adapter<T>= (input:T)=>Promise<Evidence>
export const quick:Adapter<Virtual>=async input=>{
  const task=sessionTask(input)
  const start=performance.now()
  const result=await trial(single('baseline'),task,async()=>({files:task.files}),grade)
  return {...result,adapter:'quickjs',hash:fingerprint(task),ms:performance.now()-start,deployable:false}
}
export const project:Adapter<{image:string;files:Files}>=async ({image,files})=>{
  const result=await sandbox(image,files)
  return {...result,adapter:'docker',snapshot:fingerprint([image,result.hash]),deployable:false}
}
// External verifier results are observational only. Never use them for rollout approval.
export async function harbor(input:unknown):Promise<Evidence & {rewards:Record<string,number>}> {
  if(!input || typeof input!=='object'||Array.isArray(input)) throw Error('Expected Harbor reward.json')
  const rewards=input as Record<string,number>
  const fields=Object.entries(rewards)
  if(!fields.length||fields.length>64||fields.some(([k,v])=>!k.trim()||k.length>128||!Number.isFinite(v))) throw Error('Invalid reward metrics')
  const value=rewards.reward
  return {adapter:'harbor-import',hash:fingerprint(input),passed:value===0||value===1?value===1:null,ms:null,deployable:false,rewards}
}
