import { externalToolEnv } from './external-env'
import { randomUUID } from 'node:crypto'
import { fingerprint,type Files } from '../src/workflow'

// The trusted image contains a project snapshot at /project and the benchmark runner at /verify.
// No checkout, daemon socket, user environment or writable host directory is mounted.
export async function sandbox(image:string,files:Files) {
  if (!/^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$/.test(image)) throw Error('Pinned local image required')
  const payload=JSON.stringify(files)
  if (Buffer.byteLength(payload)>1024*1024 || !Object.keys(files).length ||
    Object.entries(files).some(([file,source])=>typeof source!=='string' ||
      file.split('/').some(part=>!/^[_a-zA-Z0-9-][a-zA-Z0-9._-]*$/.test(part)))) throw Error('Invalid patch')
  const name='breeder-'+randomUUID()
  const args=['run','--name',name,'--pull=never','--rm','-i','--network=none','--read-only','--cap-drop=ALL',
    '--security-opt=no-new-privileges','--user=65534:65534','--cpus=2','--memory=1g','--pids-limit=128',
    '--tmpfs','/tmp:rw,size=256m','--entrypoint','/verify',image]
  const start=Date.now()
  const env=externalToolEnv()
  const proc=Bun.spawn(['docker',...args],{env,stdin:new Blob([payload]),stdout:'ignore',stderr:'ignore',windowsHide:true})
  let expired=false
  const timer=setTimeout(()=>{expired=true;proc.kill()},120000)
  try {
    const code=await proc.exited
    if (expired || ![0,1].includes(code)) throw Error('Sandbox unavailable or timed out')
    return {image,hash:fingerprint(files),passed:code===0,ms:Date.now()-start}
  } finally {
    clearTimeout(timer)
    if (expired) await Bun.spawn(['docker','rm','-f',name],{env,stdout:'ignore',stderr:'ignore',windowsHide:true}).exited
  }
}
