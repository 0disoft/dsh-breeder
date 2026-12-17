import {expect,test,afterEach} from 'bun:test'
import {randomUUID} from 'node:crypto'
import {appendFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {version} from '../package.json'
import {publishReport} from '../scripts/competition'
import {loadReport} from '../scripts/rollout'

const roots:string[]=[]
afterEach(()=>{
  for(const root of roots.splice(0)) rmSync(root,{recursive:true,force:true})
})

function experiment(controls=false) {
  const arms=Array.from(controls?'ABCDEFGHIJ':'ABCDEFG')
  const rows=Array.from({length:8},(_,i)=>[0,1].flatMap(repeat=>arms.map(arm=>({
    task:String(i),repeat,arm,passed:arm==='E',exhausted:false
  })))).flat()
  return {format:'breeder-review-v3',plan:{version,key:'project',config:{controls}},summary:{offline:false},rows}
}

function publish(report:ReturnType<typeof experiment>) {
  const root=mkdtempSync(join(tmpdir(),'breeder-report-'))
  roots.push(root)
  const id=randomUUID()
  const file=join(root,id+'.json')
  publishReport(file,report,event=>appendFileSync(file+'l',JSON.stringify(event)+'\n'))
  return {file,load:(seedOnly=false)=>loadReport(root,id,'project',seedOnly)}
}

test('both arm layouts require one result per task, arm and repetition',()=>{
  for(const controls of [false,true]) {
    const report=experiment(controls)
    expect(publish(report).load()).toEqual(report)
    const missing=structuredClone(report)
    missing.rows.pop()
    expect(publish(missing).load).toThrow('Incomplete experiment')
    const duplicate=structuredClone(report)
    duplicate.rows[duplicate.rows.length-1]={...duplicate.rows[duplicate.rows.length-2]}
    expect(publish(duplicate).load).toThrow('Incomplete experiment')
  }
})

test('exhaustion in any required arm prevents approval despite passing scores',()=>{
  for(const arm of ['A','B','E']) {
    const report=experiment()
    for(const row of report.rows) if(row.arm===arm && row.task==='7' && row.repeat===1) row.exhausted=true
    expect(publish(report).load).toThrow('Incomplete budget comparison')
  }
})

test('a complete report must match its receipt and come from an online competition',()=>{
  const report=experiment()
  const stored=publish(report)
  expect(stored.load()).toEqual(report)
  writeFileSync(stored.file,JSON.stringify({...report,at:'changed'}))
  expect(stored.load).toThrow('Unverified workflow')
  report.summary.offline=true
  expect(publish(report).load).toThrow('Unverified workflow')
})

test('historical seed approval cannot authorize deployment',()=>{
  const report=experiment()
  report.plan.version='2.19.0'
  const stored=publish(report)
  expect(stored.load(true)).toEqual(report)
  expect(stored.load).toThrow('Unverified workflow')
})

import {workflow} from '../scripts/workflow-service'
import {homedir} from 'node:os'
import {mkdirSync} from 'node:fs'
test('screening records can be opened but cannot resume, seed or deploy',async()=>{
  const key=randomUUID().replaceAll('-','').repeat(2)
  const root=join(homedir(),'.dsh-breeder','v2',key)
  mkdirSync(root,{recursive:true})
  roots.push(root)
  const id=randomUUID()
  const report={format:'breeder-screening-v1',id,stopped:true}
  publishReport(join(root,id+'.stopped.json'),report,()=>{})
  writeFileSync(join(root,id+'.resume'),'pending')
  const status=await workflow(key,'status')
  expect(status.runs).toEqual([id])
  expect(status.stopped).toEqual([id])
  expect(status.pending).toEqual([])
  expect(await workflow(key,'report',{id})).toEqual(report)
  for(const seed of [true,false]) expect(()=>loadReport(root,id,key,seed)).toThrow()
})
