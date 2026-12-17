import {test,expect} from 'bun:test'
import {savingsDecision} from '../src/savings'
import {fingerprint} from '../src/workflow'
import {loadReport} from '../scripts/rollout'
import {publishReport} from '../scripts/competition'
import {version} from '../package.json'
import {mkdtempSync,appendFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const policy={margin:5,required:['t0']}
function sample(n=100){
  return Array.from({length:n},(_,i)=>[0,1].flatMap(repeat=>[...'ABCDEFG'].map(arm=>({
    arm,repeat,task:'t'+i,passed:true,exhausted:false,
    steps:[{kind:'solve' as const,index:0,ms:1,hash:'test',usage:{inputTokens:50,outputTokens:arm==='E'?35:50}}]
  })))).flat()
}

test('two repeats count once and 15% is inclusive against both controls',()=>{
  const rows=sample()
  expect(savingsDecision(rows,policy).eligible).toBe(true)
  expect(savingsDecision(sample(40),policy).eligible).toBe(false)
  rows[1].steps[0].usage.inputTokens--
  expect(savingsDecision(rows,policy).eligible).toBe(false)
})

test('required failure, missing usage, duplicate and incomplete pairs block eligibility',()=>{
  const rows=sample()
  rows[4].passed=false
  expect(savingsDecision(rows,policy).reasons).toContain('필수 과제 실패 · t0')
  rows[4].passed=true
  rows[4].steps=[]
  expect(savingsDecision(rows,policy).eligible).toBe(false)
  expect(()=>savingsDecision(rows.slice(1),policy)).toThrow()
  expect(()=>savingsDecision([...rows,rows[0]],policy)).toThrow()
  expect(()=>savingsDecision(rows,{margin:11,required:[]})).toThrow()
})

test('deployment rechecks original costs even if the summary claims approval',()=>{
  const root=mkdtempSync(join(tmpdir(),'savings-'))
  try{
    const plan={version,key:'project',custom:true,config:{final:true,savings:policy},estimate:{holdout:100}}
    const rows=sample()
    const load=()=>{
      const id=randomUUID()
      const file=join(root,id+'.json')
      publishReport(file,{plan,signature:fingerprint(plan),rows,summary:{offline:false,savings:{eligible:true}}},
        event=>appendFileSync(file+'l',JSON.stringify(event)))
      return loadReport(root,id,'project')
    }
    expect(load().plan.config.final).toBe(true)
    rows[4].steps[0].usage.outputTokens++
    expect(load).toThrow('Unverified workflow')
    rows[4].steps[0].usage.outputTokens--
    plan.config.final=false
    expect(load).toThrow('Unverified workflow')
  }finally{rmSync(root,{recursive:true,force:true})}
})
