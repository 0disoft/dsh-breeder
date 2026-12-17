import {randomUUID} from 'node:crypto'
import {openSync,closeSync,renameSync,readFileSync,unlinkSync,existsSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fingerprint} from '../src/workflow'

// The caller holds the run lock. Only a report with a completed receipt is visible.
export function publishReport(file:string,report:object,log:(event:unknown)=>void) {
  if (existsSync(file)) throw Error('Report already exists')
  const temp=file+'.'+randomUUID()+'.tmp'
  try {
    writeFileSync(temp,JSON.stringify(report),{flag:'wx',mode:0o600})
    log({completed:true,hash:fingerprint(report)})
    renameSync(temp,file)
  } catch(error) {
    if (existsSync(temp)) unlinkSync(temp)
    throw error
  }
}

export function reserveHoldouts(dir:string,tasks:string[],id:string,final:boolean,resume:boolean) {
  const created:string[]=[]
  try {
    for(const task of tasks) {
      const path=join(dir,task)
      let fd:number
      try {
        fd=openSync(path,'wx',0o600)
      } catch(error) {
        if(!(error instanceof Error && 'code' in error && error.code==='EEXIST')) throw error
        if(final && (!resume || readFileSync(path,'utf8')!==id)) throw Error('Final evaluation requires unused tasks')
        continue
      }
      created.push(path)
      try {writeFileSync(fd,id)} finally {closeSync(fd)}
    }
  } catch(error) {
    const failures:unknown[]=[]
    for(const path of created) {
      try {unlinkSync(path)} catch(cleanup) {failures.push(cleanup)}
    }
    if(failures.length) throw new AggregateError([error,...failures],'Holdout reservation and rollback failed: '+String(error))
    throw error
  }
}
