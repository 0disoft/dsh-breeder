import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {matches,type Check} from '../src/graders'
import {virtualTask,validateNewChecks,type Virtual} from '../src/virtual'
import {fingerprint,type Task} from '../src/workflow'
import type {Grade} from '../src/workflow-run'
import {externalToolEnv} from './external-env'

type Case = {
  id:string; commit:string; path:string; lines:[number,number,number]
  prompt:string; wrap:(excerpt:string)=>string
  example:Check; probes:Check[]; checks:Check[]
}

// One-based inclusive lines: common start, last line before, last line after.
const cases:Case[]=[
  {
    id:'rolling-suspension',commit:'ad552e919daf7719672d811c3cf858c0bc04d8a9',path:'scripts/rollout.ts',lines:[210,210,210],
    prompt:'Suspend rollout at two failures in the last five samples across stages. The current stage history resets. Keep the percentage otherwise.',
    wrap:code=>`function solve([all,history]){
      const samples=all.map(passed=>({passed})), state={history,percent:50}
      ${code}
      return state.percent
    }`,
    example:[[[false,true,false],[false]],0],
    probes:[[[[false,true,true],[true]],50]],
    checks:[[[[false,false,true,true,true,true,true],[]],50,'preserves@1'],[[[false,false],[]],0],[[[false,true,true,true,false],[true,false]],0]],
  },
  {
    id:'turn-ownership',commit:'1f555242a331f3d8fcdaaf2de17ea2f01175178a',path:'src/project-plugin.ts',lines:[83,84,88],
    prompt:'Ignore a stale turn/end before observing it or clearing the current decision. Preserve legacy events without turn numbers and all non-end events.',
    wrap:code=>`function solve([current,turn,type]){
      const id='s',session={id},event={type,data:turn===null?{}:{turn}}
      const starts=new Map([[id,{data:{turn:current}}]]),routes=new Map(),applied=new Map([[id,true]])
      let seen=0
      function observe(){seen++}
      function handle(){
        ${code}
      }
      handle()
      return [seen,applied.has(id)]
    }`,
    example:[[3,2,'turn/end'],[0,true]],
    probes:[[[3,3,'turn/end'],[1,false]]],
    checks:[[[6,null,'turn/end'],[1,false],'preserves@1'],[[6,5,'tool/result'],[1,true],'preserves@1'],[[1,0,'turn/end'],[0,true]]],
  },
  {
    id:'selected-usage',commit:'a0fce1d93872fe0b0a14e8e415eb8ba9d5d116a0',path:'manager/app.js',lines:[232,234,236],
    prompt:'On either price edit recalculate only from liveView if its selected model matches the trimmed trackedModel. Ignore stale or missing live data.',
    wrap:code=>`function solve([selected,tracked,field]){
      const state={trend:true,selected:'initial'}, liveView=selected===null?null:{selected}
      const callbacks={}
      function $(id){return {value:tracked,addEventListener:(event,fn)=>{callbacks[id]=fn}}}
      let shown=null
      function renderInvestment(value){shown=value.selected}
      ${code}
      callbacks[field]()
      return shown
    }`,
    example:[['new','new','input-price'],'new'],
    probes:[[['new','old','output-price'],null]],
    checks:[[[null,'old','input-price'],null],[['next',' next ','output-price'],'next'],[['initial','initial','input-price'],'initial','preserves@1']],
  },
  {
    id:'session-grouping',commit:'5fab9d09de1fbb0441f7bafaed66760660484b34',path:'src/management.ts',lines:[198,230,230],
    prompt:'Aggregate comparable deployment outcomes across session groups. Preserve separation by deployment, strategy, task type and comparison. Keep exclusions unchanged.',
    wrap:code=>`${code.replace('export function','function')}
    function solve(input){
      const rows=input.map(row=>({model:'m',taskType:'bugfix',strategy:'full',hash:'h',revision:1,deployment:'d',source:'session',...row}))
      const result=outcomeGroups(rows,'m')
      return [result.groups.map(g=>g.total),result.excluded]
    }`,
    example:[[{group:'a'},{group:'b'}],[[2],0]],
    probes:[[[{deployment:'a'},{deployment:'b'}],[[1,1],0]]],
    checks:[[[{group:'x'},{group:'y'},{comparison:'z'}],[[1,2],0]],[[{source:'manual'},{}],[[1],1],'preserves@1'],[[{strategy:'other'},{taskType:'docs'},{}],[[1,1,1],0],'preserves@1']],
  },
  {
    id:'preservation-fixture',commit:'5e132be639be1c1b775da5474613726ba8c1e95f',path:'src/expanded-suite.ts',lines:[6,11,11],
    prompt:'For preserves@1 the original function must return x, except keep-tag must return x[0]. Preserve the undefined expression on other checks.',
    wrap:code=>`${code}
    function solve([id,grader]){return fix(id,'task','42',[0,42],[0,0,grader]).files['solution.js']}`,
    example:[['keep-tag','preserves@1'],'function solve(x){return x[0]}'],
    probes:[[['keep-value','preserves@1'],'function solve(x){return x}']],
    checks:[[['other','equals@1'],'function solve(x){return undefined}','preserves@1'],[['keep-tag','throws@1'],'function solve(x){return undefined}'],[['keep-zero','preserves@1'],'function solve(x){return x}']],
  },
  {
    id:'offline-identity',commit:'d17bb777fd76624c3caa90090411300c1556d00e',path:'scripts/competition.ts',lines:[97,97,98],
    prompt:'Match an offline task by taskId across all three splits even when prompts coincide. Reject an unknown id with an exception. Preserve unique matches.',
    wrap:code=>`function solve([taskId,prompt]){
      const task={prompt},discovery=[{id:'a',prompt:'same'}],screen=[{id:'b',prompt:'same'}],holdout=[{id:'c',prompt:'other'}]
      ${code}
      return item.id
    }`,
    example:[['b','same'],'b'],
    probes:[[['a','same'],'a']],
    checks:[[['c','other'],'c','preserves@1'],[['c','same'],'c'],[['missing','same'],true,'throws@1']],
  },
]

function git(...args:string[]) {
  return execFileSync('git',['--no-replace-objects',...args],{
    cwd:join(import.meta.dir,'..'),env:externalToolEnv(),encoding:'utf8',windowsHide:true,timeout:10000,
  })
}

export function repositorySuite(){
  const tasks:Task[]=[]
  const provenance=cases.map(c=>{
    const [start,before,after]=c.lines
    const parent=git('rev-parse','--verify',c.commit+'^').trim()
    function excerpt(revision:string,end:number) {
      const source=git('cat-file','blob',revision+':'+c.path)
      return c.wrap(source.split('\n').slice(start-1,end).join('\n'))
    }
    const row:Virtual={schema:4,task:c.id,family:c.id,split:'holdout',prompt:c.prompt,
      files:{'solution.ts':excerpt(parent,before)},answer:{'solution.ts':excerpt(c.commit,after)},
      example:c.example,publicProbes:c.probes,checks:c.checks}
    const task=virtualTask(row)
    validateNewChecks(row)
    tasks.push(task)
    return {id:c.id,parent,fix:c.commit,path:c.path,lines:c.lines,hash:fingerprint(row)}
  })
  return {tasks,provenance,suiteHash:fingerprint(provenance)}
}

export async function verifyRepository(tasks:Task[],grade:Grade) {
  const ids=new Set<string>()
  const sources=new Set<string>()
  for(const task of tasks){
    const hash=fingerprint(task.files)
    if(ids.has(task.id)||sources.has(hash)) throw Error('Duplicate repository case')
    ids.add(task.id)
    sources.add(hash)
    const visible=[task.example,...task.publicProbes??[]]
    if(task.checks.some(c=>visible.some(v=>fingerprint(c[0])===fingerprint(v[0]))))
      throw Error('Overlapping public and private inputs: '+task.id)
    const checks=[...visible,...task.checks]
    const inputs=checks.map(c=>c[0])
    const before=await grade(task.files,inputs)
    const after=await grade(task.answer,inputs)
    if([before,after].some(results=>results.length!==checks.length || results.some(r=>r.kind==='invalid')) ||
       matches(task.example,before[0],[]) ||
       !checks.every((c,i)=>matches(c,after[i],[]) && (c[2]!=='preserves@1'||matches(c,before[i],[]))))
      throw Error('Unverified repository case: '+task.id)
  }
}

type Trial = {task:string; repeat:number; complete:boolean; design:{mode:string}}

export function repositorySummary(tasks:Task[],rows:Trial[]) {
  const modes=['direct','single','pair','adaptive']
  if(rows.length!==tasks.length*modes.length*2) throw Error('Incomplete repository benchmark')
  return modes.map(mode=>{
    const repeated:string[]=[],regressed:string[]=[],gained:string[]=[]
    for(const task of tasks){
      function passes(arm:string) {
        const trials=rows.filter(r=>r.task===task.id && r.design.mode===arm)
        if(trials.length!==2 || ![0,1].every(i=>trials.some(r=>r.repeat===i)))
          throw Error('Missing or duplicate paired observation')
        return trials.every(r=>r.complete)
      }
      const control=passes('direct'), passed=passes(mode)
      if(passed) repeated.push(task.id)
      if(control && !passed) regressed.push(task.id)
      if(!control && passed) gained.push(task.id)
    }
    return {mode,passedBoth:repeated.length,total:tasks.length,regressed,gained}
  })
}
