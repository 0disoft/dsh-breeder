import { executeFlow, type Task, type Files, type Workflow, type Output, type Step } from './workflow'
import { matches, type Result, type Check } from './graders'

export type Challenge = Pick<Task,'prompt'|'files'|'example'>
export type Solve = (task:Challenge,instruction:string,index:number) => Promise<Output>
export type Grade = (files:Files, inputs:unknown[]) => Promise<Result[]>
export function branches(instructions:string[],review=false):Workflow {
  const nodes:Workflow['nodes'] = []
  const tested = instructions.map(instruction => {
    nodes.push({kind:'solve',from:[],instruction})
    if (review) nodes.push({kind:'review',from:[nodes.length-1],instruction:'Find a counterexample and correct any defect. Preserve valid behavior.'})
    nodes.push({kind:'test',from:[nodes.length-1]})
    return nodes.length-1
  })
  nodes.push({kind:'select',from:tested})
  return {schema:1,nodes}
}

export async function trial(flow:Workflow, task:Task, solve:Solve, grade:Grade, log?:(step:Step)=>void, adaptive=false, reviewer:Solve=solve) {
  const {prompt,files,example} = task
  const diagnostics:Record<string,number>={}
  const record=(key:string)=>{diagnostics[key]=(diagnostics[key]??0)+1}
  const events = (result:Files) => Object.keys(files).filter(name=>files[name]!==result[name]).map(file=>({op:'write',file}))
  async function test(result:Files, checks:Check[]) {
    const outputs = await grade(result,checks.map(c=>c[0]))
    return checks.every((check,i)=>matches(check,outputs[i] ?? {kind:'invalid'},events(result)))
  }
  const run = await executeFlow(flow,async (node,inputs,index)=>{
    if (node.kind==='test') return {files:inputs[0].files,pass:await test(inputs[0].files,[example])}
    if (node.kind==='select') {
      const valid=inputs.filter(i=>i.pass)
      const x=example[0]
      const probes=typeof x==='number'?[x-1,x+1,0]:typeof x==='string' && Object.keys(files).every(k=>/[.][jt]s$/.test(k))?['',x.trim(),x+' ']:[]
      const ranked=await Promise.all(valid.map(async item=>{
        const results=valid.length>1 && probes.length?await grade(item.files,probes):[]
        return {item,invalid:results.filter(r=>r.kind==='invalid').length,changes:events(item.files).length}
      }))
      ranked.sort((a,b)=>a.invalid-b.invalid || a.changes-b.changes)
      const selected=ranked[0]?.item ?? inputs[0]
      return {files:selected.files,pass:selected.pass}
    }
    let before=false
    if (node.kind==='review') {
      const passed = await test(inputs[0].files,[example])
      before=passed
      if (adaptive && passed && Object.keys(files).length===1 && events(inputs[0].files).length===0) return {files:inputs[0].files,pass:true}
      if (!passed) node = {...node,instruction:'The public example failed. Trace the mismatch and fix the cause. '+node.instruction}
    }
    const out = await (node.kind==='review'?reviewer:solve)(structuredClone({prompt,files:inputs[0]?.files ?? files,example}),node.instruction ?? '',index)
    const names = Object.keys(files)
    if (Object.keys(out.files).length !== names.length || names.some(k=>typeof out.files[k]!=='string' || out.files[k].length>4096)) throw Error('Invalid files')
    if (node.kind==='review') {
      const after=await test(out.files,[example])
      record(before===after?'unchanged':after?'corrected':'damaged')
      if (before && !after) return {...out,files:inputs[0].files,pass:true}
    }
    return {...out,files:Object.fromEntries(names.map(k=>[k,out.files[k]]))}
  },log)
  // Hidden checks never participate in branch selection.
  const checks=[example,...task.checks]
  const results=await grade(run.output.files,checks.map(c=>c[0]))
  let passed=true
  checks.forEach((check,i)=>{
    const result=results[i]??{kind:'invalid'}
    if (matches(check,result,events(run.output.files))) return
    passed=false
    record(result.kind==='invalid'?'invalid':check[2]??'equals@1')
  })
  return {diagnostics,hash:run.hash,steps:run.steps,passed,artifact:run.output.files}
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
    return pending
  }
}
