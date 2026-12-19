import { reviewBudget } from './review-budget'
import {isDeepStrictEqual} from 'node:util'
import {inspectDraft} from './hard-probes'
import { executeFlow, type Task, type Files, type Workflow, type Output, type Step } from './workflow'
import { matches, type Result, type Check } from './graders'

export type Challenge = Pick<Task,'prompt'|'files'|'example'>
export type Solve = (task:Challenge,instruction:string,index:number,partial?:boolean,taskId?:string) => Promise<Output>
export type Grade = (files:Files, inputs:unknown[]) => Promise<Result[]>
export { branches } from './workflow-plan'

export async function inspectProject(task:Pick<Task,'files'|'example'|'publicProbes'>,result:Files,grade:Grade){
  const probes=[task.example,...task.publicProbes??[]]
  const outputs=await grade(result,probes.map(c=>c[0]))
  if(outputs.length!==probes.length) throw Error('Incomplete public probe results')
  const failed=new Set<string>()
  const changes=Object.keys(task.files).filter(name=>task.files[name]!==result[name]).map(file=>({op:'write',file}))
  probes.forEach((c,i)=>{
    if(!matches(c,outputs[i],changes)) failed.add(i?'boundary:'+i:'example')
  })
  return {publicFailed:failed.has('example'),failed,reasons:[...failed]}
}

export async function preservesOriginal(files:Files,checks:Check[],grade:Grade){
  const preserved=checks.filter(check=>check[2]==='preserves@1')
  if(!preserved.length) return true
  const initial=await grade(files,preserved.map(check=>check[0]))
  return preserved.every((check,i)=>matches(check,initial[i]??{kind:'invalid'},[]))
}

export async function trial(flow:Workflow|import('./graph').Graph, task:Task, solve:Solve, grade:Grade, log?:(step:Step)=>void, adaptive=false, reviewer:Solve=solve,hard=false,probes:{input:unknown;value:unknown}[]=[]) {
  const {prompt,files,example} = task
  const budget = reviewBudget(flow.schema === 2 ? flow.limits.maxCalls : flow.nodes.length)
  const diagnostics:Record<string,number>={}
  const record=(key:string)=>{diagnostics[key]=(diagnostics[key]??0)+1}
  const events = (result:Files) => Object.keys(files).filter(name=>files[name]!==result[name]).map(file=>({op:'write',file}))
  async function test(result:Files, checks:Check[]) {
    const outputs = await grade(result,checks.map(c=>c[0]))
    return checks.every((check,i)=>matches(check,outputs[i] ?? {kind:'invalid'},events(result)))
  }
  function boundaryInputs(selection=false){
    const x=example[0]
    if(typeof x==='number') return [x-1,x+1,0]
    if(typeof x==='string' && Object.keys(files).every(k=>/[.][jt]s$/.test(k)))
      return selection?['',x.trim(),x+' ']:['',x.trim()]
    return []
  }
  async function inspect(result:Files){
    if(hard){
      const report=await inspectDraft({id:task.id,prompt,files,example},result,grade)
      if(probes.length){
        const outputs=await grade(result,probes.map(p=>p.input))
        if(outputs.length!==probes.length) throw Error('Incomplete evolved probes')
        for(const [i,probe] of probes.entries()){
          if(!isDeepStrictEqual(outputs[i],{kind:'value',value:probe.value})){
            report.failed.add('evolved:'+i)
            report.reasons.push('evolved:'+i)
          }
        }
      }
      return report
    }
    if(task.publicProbes) return inspectProject(task,result,grade)
    const x=example[0]
    const extra=boundaryInputs()
    const checks=await grade(result,[x,...extra])
    const publicFailed=!matches(example,checks[0]??{kind:'invalid'},events(result))
    const failed=new Set<string>()
    if(publicFailed) failed.add('example')
    extra.forEach((_,i)=>{
      if(checks[i+1]?.kind!=='value') failed.add('boundary:'+i)
    })
    return {publicFailed,failed,reasons:[...failed]}
  }
  const run = await executeFlow(flow,async (node,inputs,index)=>{
    if (node.kind==='test') return {files:inputs[0].files,pass:await test(inputs[0].files,[example])}
    if (node.kind==='select') {
      const valid=inputs.filter(i=>i.pass)
      const probes=boundaryInputs(true)
      const ranked=await Promise.all(valid.map(async item=>{
        if(valid.length>1 && (hard || task.publicProbes)){
          return {item,invalid:(await inspect(item.files)).failed.size,changes:events(item.files).length}
        }
        const results=valid.length>1 && probes.length?await grade(item.files,probes):[]
        return {item,invalid:results.filter(r=>r.kind==='invalid').length,changes:events(item.files).length}
      }))
      ranked.sort((a,b)=>a.invalid-b.invalid || a.changes-b.changes)
      const selected=ranked[0]?.item ?? inputs[0]
      return {files:selected.files,pass:selected.pass}
    }
    if (node.kind==='probe') {
      if(hard || task.publicProbes){
        const report=await inspect(inputs[0].files)
        return {files:inputs[0].files,pass:report.failed.size===0}
      }
      const extra=boundaryInputs()
      const pass=await test(inputs[0].files,[example])
      const invalid=extra.length && (await grade(inputs[0].files,extra)).some(r=>r.kind==='invalid')
      return {files:inputs[0].files,pass:pass && !invalid}
    }
    if (node.kind==='repair' && inputs[0].pass) return {files:inputs[0].files,pass:true}
    const guides:Record<string,string>={
      specify:'Derive acceptance criteria from the request and public example before implementing.',
      inspect:'Trace the current implementation on the public example and fix the first divergence.',
      hypothesize:'Compare two possible causes against the example and implement the better supported fix.',
      repair:'Correct the failed public check or invalid boundary probe.',
      finalize:'Remove unnecessary edits and preserve the public contract.'
    }
    const guide=guides[node.kind] ?? ''
    const reviewing=['review','repair','finalize'].includes(node.kind)
    const names=Object.keys(files)
    const previous=inputs[0]?.files ?? files
    const before=reviewing?await inspect(previous):undefined
    if(before){
      const passed=!before.publicFailed
      if(node.when){
        const needed=!passed || (node.when==='evidence' &&
          (before.failed.size>0 || (!hard && events(previous).length===0)))
        record(needed?'reviewRequested':'reviewSkipped')
        if(!needed) return {files:previous,pass:true}
      }
      if(!node.when && adaptive && passed && (!task.publicProbes || !before.failed.size) && names.length===1 && events(previous).length===0)
        return {files:previous,pass:true}
      if(!passed) node={...node,instruction:'The public example failed. Trace the mismatch and fix the cause. '+node.instruction}
    }
    const partial=reviewing && names.length>1
    const hints=hard && partial && before?.reasons.length?
      'Public diagnostics: '+before.reasons.join(', ')+'. Check '+(before.reasons.includes('helper')?'rule.js and probe handling':'solution.js')+' first.':''
    const feedback=task.publicProbes && before ? task.publicProbes.filter((_,i)=>before.failed.has('boundary:'+(i+1))) : []
    const instruction=[guide,node.instruction,hints,feedback.length?'Failed public checks: '+JSON.stringify(feedback):''].filter(Boolean).join(' ')
    budget.begin()
    const out=await (reviewing?reviewer:solve)(structuredClone({prompt,files:previous,example}),instruction,index,partial,task.id)
    if (out.usage) budget.record(out.usage.inputTokens + out.usage.outputTokens)
    const valid=!out.invalidPatch && out.files && typeof out.files==='object' && !Array.isArray(out.files) &&
      Object.keys(out.files).every(k=>Object.hasOwn(files,k) && typeof out.files[k]==='string' && out.files[k].length<=4096)
    if(!valid || (!partial && Object.keys(out.files).length!==names.length)){
      if(!partial || !before) throw Error('Invalid files')
      record('invalidPatch')
      return {...out,files:previous,pass:!before.publicFailed}
    }
    const merged=Object.fromEntries(names.map(k=>[k,Object.hasOwn(out.files,k)?out.files[k]:previous[k]]))
    if(before){
      if(partial && Object.keys(out.files).length<names.length) record(Object.keys(out.files).length?'partialReview':'noChange')
      const after=names.every(k=>merged[k]===previous[k])?before:await inspect(merged)
      if([...after.failed].some(key=>!before.failed.has(key))){
        record('damaged')
        return {...out,files:previous,pass:!before.publicFailed}
      }
      record(after.failed.size<before.failed.size?'corrected':'unchanged')
    }
    return {...out,files:merged}
  },log)
  // Hidden checks never participate in branch selection.
  const checks=[example,...(task.publicProbes??[]),...task.checks]
  const results=await grade(run.output.files,checks.map(c=>c[0]))
  let passed=true
  checks.forEach((check,i)=>{
    const result=results[i]??{kind:'invalid'}
    if (matches(check,result,events(run.output.files))) return
    passed=false
    record(result.kind==='invalid'?'invalid':check[2]??'equals@1')
  })
  if(passed && !await preservesOriginal(files,checks,grade)){
    passed=false
    record('preserves@1')
  }
  return {usageSummary:budget.snapshot(),diagnostics,hash:run.hash,steps:run.steps,passed,artifact:run.output.files}
}

export function cachedGrade(grade:Grade):Grade {
  const cache=new Map<string,Promise<Result[]>>()
  return (files,inputs)=>{
    const key=JSON.stringify([files,inputs])
    const found=cache.get(key)
    if (found) return found
    if (cache.size>=128) cache.delete(cache.keys().next().value!)
    const pending=grade(files,inputs)
    cache.set(key,pending)
    pending.catch(()=>{if(cache.get(key)===pending) cache.delete(key)})
    return pending
  }
}
