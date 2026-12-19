import {combinePools,selectProbes,plateau} from '../src/probe-selection'
import {trialScope} from './recovery'
import {graphOf} from '../src/experiment'
import {extendPool,prepareProbes,probeResults,probePrompt,type ProbePool} from '../src/evolved-probes'
import {adaptiveRounds,evaluationRules} from '../src/run-contract'
import {appendFileSync, writeFileSync} from 'node:fs'
import {adaptiveDiscovery as discovery, adaptiveScreen as screen, holdout} from '../src/hard-suite'
import {inspectDraft,taskFamily,type Family} from '../src/hard-probes'
import {cachedGrade,inspectProject,trial, type Grade, type Solve} from '../src/workflow-run'
import {materialize} from '../src/workflow-plan'
import {single, fingerprint, type Task, type Step} from '../src/workflow'
import {grade} from './harness-runner'
import type {Spending} from '../src/spending'

export type Signals = {failed:boolean, length:number, branches:number}
export type Gate = {length:number, branches:number, probes?:true, evidenceOnly?:never} |
  {evidenceOnly:true, probes?:never, length?:never, branches?:never}
export function review(s:Signals, gate:Gate, flagged?:boolean) {
  if((gate.probes || gate.evidenceOnly) && typeof flagged!=='boolean') throw Error('Missing public probe decision')
  if(gate.evidenceOnly) return flagged===true
  return (gate.probes && flagged===true) || s.failed || s.length >= gate.length || s.branches >= gate.branches
}

const full = materialize({prompts:[''],review:true,routes:[{start:'solve',steps:['review','repair']}]})
export function metrics(passed:boolean, steps:Step[]) {
  return {passed, tokens:steps.reduce((n,s)=>n+(s.usage?s.usage.inputTokens+s.usage.outputTokens:0),0),
    cost:steps.reduce((n,s)=>n+(s.usd??0),0)}
}

type Checks=Awaited<ReturnType<typeof prepareProbes>>
async function draftSignals(task:Task,worker:Solve,grade:Grade,checks:Checks,project=false) {
  const {prompt,files,example}=task
  const started = performance.now()
  const draft=await worker({prompt,files,example},'',0)
  const draftMs = performance.now() - started
  if(!draft.usage) throw Error('Missing usage')
  const {reasons,publicFailed,nullFailed}=project?
    {...await inspectProject(task,draft.files,grade),nullFailed:false}:await inspectDraft({id:task.id,prompt,example,files},draft.files,grade)
  const code=project?Object.values(draft.files).join('\n'):draft.files['solution.js']
  const signals={
    failed:publicFailed || nullFailed || (!project && !code.includes('probe')),
    length:draft.usage.outputTokens,
    branches:(code.match(/\b(if|for|while|case|catch)\b|\?|&&|\|\|/g)??[]).length
  }
  // Freeze routing before any private grading. The control always runs, sharing the draft.
  const probes=await probeResults(draft.files,checks,grade)
  if(probes.some(p=>p.failed)) reasons.push('evolved')
  const flagged=reasons.length>0
  return {draft,draftMs,signals,reasons,flagged,probes}
}

const paths={review:graphOf(full),skip:graphOf(single('baseline'))}
export async function executeDraft(task:Task,worker:Solve,grade:Grade,checks:Checks,
  rules:Rules|undefined,compare:boolean,graphs=paths,project=false){
  const evaluate=project?grade:cachedGrade(grade)
  const {draft,draftMs,signals,reasons,flagged,probes}=await draftSignals(task,worker,evaluate,checks,project)
  const decision=rules && decide(rules,task.id,signals,flagged)
  const reviewed=compare||decision?.selected
  const solve:Solve=async()=>draft
  const result=await trial(reviewed?graphs.review:graphs.skip,task,solve,evaluate,undefined,!project,worker,!project,checks)
  const original=reviewed?await trial(graphs.skip,task,solve,evaluate):result
  if(original.steps[0].hash!==result.steps[0].hash) throw Error('Draft mismatch')
  // The first graph step reuses the draft. Count its original model time only once.
  const single = { ...original.usageSummary, ms: Math.round(draftMs), passed: original.passed }
  const reviewedUsage = { ...result.usageSummary, passed: result.passed,
    ms: Math.round(draftMs + result.steps.slice(1).reduce((ms, step) => ms + step.ms, 0)) }
  const comparison = { single, full: compare ? reviewedUsage : undefined,
    conditional: decision ? (decision.selected ? reviewedUsage : single) : undefined }
  return {result,comparison,decision,signals,reasons,flagged,probes,base:metrics(original.passed,original.steps),checksHash:fingerprint(checks)}
}

export async function pair(task:Task,repeat:number,worker:Solve,grade:Grade,checks:Checks,gate?:Gate){
  const {result,comparison,decision,signals,reasons,flagged,probes,base,checksHash}=await executeDraft(task,worker,grade,checks,
    gate?{gate,families:{}}:undefined,true)
  return {comparison,diagnostics:result.diagnostics,id:task.id,repeat,signals,selected:decision?.selected,flagged,reasons,
    checksHash,decision,probes,base,full:metrics(result.passed,result.steps)}
}
type Row=Awaited<ReturnType<typeof pair>>
type Comparison=Pick<Row,'base'|'full'|'signals'> & {flagged?:boolean}
export function score(rows:Comparison[],gate?:Gate | false | 'evidence') {
  let passed=0,tokens=0,cost=0,reviews=0
  for(const row of rows) {
    const use=gate===undefined || (gate!==false && review(row.signals,gate==='evidence'?{evidenceOnly:true}:gate,row.flagged))
    const result=use?row.full:row.base
    if(use) reviews++
    if(result.passed) passed++
    tokens+=result.tokens
    cost+=result.cost
  }
  return {gate,passed,tokens,cost,reviews}
}

export function rankGates(train:Comparison[],validation:Comparison[]){
  if(!train.length) throw Error('Missing review samples')
  const thresholds=[180,250,350,500,2049].flatMap(length=>
    [4,7,10,15,9999].map(branches=>({length,branches})))
  const gates:Gate[]=[...thresholds,...thresholds.map(g=>({...g,probes:true as const})),{evidenceOnly:true}]
  const candidates=gates.map(gate=>({...score(train,gate),gate}))
    .sort((a,b)=>b.passed-a.passed || a.tokens-b.tokens)
  const evaluated=candidates.map(c=>({...c,screen:score(validation,c.gate)}))
  function quality(pool:typeof evaluated){
    const top=pool[0]
    const tied=pool.filter(c=>c.passed===top.passed && c.tokens===top.tokens)
    tied.sort((a,b)=>b.screen.passed-a.screen.passed || a.screen.tokens-b.screen.tokens)
    return {winner:tied[0],ties:tied.length}
  }
  const {winner,ties}=quality(evaluated)
  const legacyGate=quality(evaluated.filter(c=>!c.gate.probes && !c.gate.evidenceOnly)).winner.gate
  const efficient=evaluated.filter(c=>c.passed+c.screen.passed>0)
    .sort((a,b)=>(a.tokens+a.screen.tokens)/(a.passed+a.screen.passed)-
      (b.tokens+b.screen.tokens)/(b.passed+b.screen.passed) ||
      b.passed+b.screen.passed-a.passed-a.screen.passed)[0]??winner
  const wins=(c:typeof winner)=>c.passed+c.screen.passed
  const tokens=(c:typeof winner)=>c.tokens+c.screen.tokens
  const best=Math.max(...evaluated.map(wins))
  const margin=2
  const balanced=evaluated.filter(c=>(best-wins(c))*100<=margin*(train.length+validation.length))
    .sort((a,b)=>tokens(a)-tokens(b)||wins(b)-wins(a))[0]
  return {gate:winner.gate,legacyGate,economyGate:efficient.gate,balancedGate:balanced.gate,margin,ties,candidates:evaluated}
}

type Sample=Comparison & {id?:string}
export function selectGate(train:Sample[],validation:Sample[]=[]){
  const global=rankGates(train,validation)
  const families:Partial<Record<Family,Gate>>={}
  const family=(row:Sample)=>row.id && taskFamily(row.id)
  for(const key of new Set(train.map(family))){
    if(!key) continue
    const local=rankGates(train.filter(r=>family(r)===key),validation.filter(r=>family(r)===key))
    families[key]=local.balancedGate
  }
  return {...global,families}
}

export function scoreFamilies(rows:(Comparison & {id:string})[],selection:ReturnType<typeof selectGate>){
  const total={passed:0,tokens:0,cost:0,reviews:0}
  for(const row of rows){
    const {gate}=decide(policyRules('family',selection),row.id,row.signals,row.flagged)
    const result=score([row],gate)
    total.passed+=result.passed
    total.tokens+=result.tokens
    total.cost+=result.cost
    total.reviews+=result.reviews
  }
  return total
}

export function detection(rows:Pick<Row,'base'|'full'|'selected'|'flagged'>[],key:'selected'|'flagged'){
  let missed=0,detected=0,unnecessary=0,recovered=0,damaged=0
  for(const row of rows){
    if(!row[key]){
      if(!row.base.passed) missed++
    }else if(row.base.passed){
      unnecessary++
      if(!row.full.passed) damaged++
    }else{
      detected++
      if(row.full.passed) recovered++
    }
  }
  return {missed,detected,unnecessary,recovered,damaged}
}

export const policies=['quality','economy','balanced','family','evidence'] as const
export type Policy=typeof policies[number]
type Rules={gate:Gate;families:Partial<Record<Family,Gate>>}
export function policyRules(mode:Policy,selection:Pick<ReturnType<typeof selectGate>,'gate'|'balancedGate'|'economyGate'|'families'>):Rules{
  const gate:Gate=mode==='quality'?selection.gate:mode==='economy'?selection.economyGate:
    mode==='evidence'?{evidenceOnly:true}:selection.balancedGate
  const families:Partial<Record<Family,Gate>>=mode==='family'?selection.families:{}
  return {gate,families}
}
export function decide(rules:Rules,id:string,signals:Signals,flagged?:boolean){
  const family=taskFamily(id)
  const local=family && rules.families[family]
  const gate=local??rules.gate
  const selected=review(signals,gate,flagged)
  const reason=!selected?'skip':(gate.evidenceOnly||gate.probes)&&flagged?'probe':
    signals.failed?'failure':signals.length>=gate.length!?'length':'branches'
  return {gate,selected,reason,source:local?family:'global'}
}
export function freezePolicy(mode:Policy,selection:ReturnType<typeof selectGate>,pool:ProbePool,model:string){
  const policy=structuredClone({schema:1,mode,model,...policyRules(mode,selection),pool,...paths})
  return {policy,digest:fingerprint(policy)}
}

export function freezeProjectPolicy(mode:Policy,discovery:Comparison[],screen:Comparison[],model:string){
  const selection=rankGates(discovery,screen)
  return freezePolicy(mode,{...selection,families:{}},{},model)
}

export async function runPolicy(task:Task,repeat:number,worker:Solve,grade:Grade,pack:ReturnType<typeof freezePolicy>){
  const {policy,digest}=pack
  if(fingerprint(policy)!==digest) throw Error('Changed review policy')
  const checks=await prepareProbes(task,policy.pool,grade)
  const {result,comparison,decision,signals,reasons,base,checksHash}=await executeDraft(task,worker,grade,checks,policy,false,policy)
  if(!decision) throw Error('Missing decision')
  const {steps,hash,diagnostics}=result
  return {base,comparison,task:task.id,repeat,digest,hash,decision,checksHash,gate:decision.gate,selected:decision.selected,signals,reasons,diagnostics,steps,
    repaired:steps.some(step=>step.kind==='repair' && !!step.usage),...metrics(result.passed,steps)}
}

export function conditions(rows:{id?:string;task?:string;repeat:number;checksHash:string}[],model:string){
  const probes=fingerprint(rows.map(r=>[r.task??r.id,r.repeat,r.checksHash]))
  const fields={probes,...evaluationRules(model),model}
  return {...fields,digest:fingerprint(fields)}
}

export async function adaptive(dir:string,worker:Solve,spend:Spending,invalid:()=>number,model='deepseek-flash',tick?:(phase:string,task:string)=>void,evaluate:Grade=grade,finish?:(stage:'discovery'|'screen')=>void,propose?:Solve,mode?:Policy,rounds=2,resume=false,
  complete:<T>(id:string,run:()=>Promise<T>)=>Promise<T>=(id,run)=>trialScope.run(id,run)) {
  const log=dir+'/pairs.jsonl'
  writeFileSync(log,'',{flag:resume?'w':'wx'})
  let pool:ProbePool={}
  async function collect(name:string,tasks:Task[],count:number,gate?:Gate,offset=0) {
    const jobs=tasks.flatMap(task=>{
      let pending:Promise<Checks>|undefined
      const checks=()=>pending??=prepareProbes(task,pool,evaluate)
      return Array.from({length:count},(_,i)=>({task,checks,i:i+offset}))
    })
    const rows:Row[]=[]
    for(let i=0;i<jobs.length;i+=6) {
      tick?.(name,String(i+1))
      const batch=await Promise.allSettled(jobs.slice(i,i+6).map(async job=>{
        const row=await complete([name,job.task.id,job.i].join('/'),async()=>pair(job.task,job.i,worker,evaluate,await job.checks(),gate))
        appendFileSync(log,JSON.stringify({name,...row})+'\n')
        return row
      }))
      for(const item of batch){
        if(item.status==='rejected') throw item.reason
        rows.push(item.value)
      }
      console.log(name,rows.length,spend.requests,spend.cost.toFixed(5))
    }
    return rows
  }
  const train:Row[]=[]
  const generations=[]
  const startTokens=spend.tokens
  let recent:ProbePool={}
  for(let generation=0;generation<rounds;generation++){
    tick?.('공개 검사 생성',String(generation+1))
    const feedback={previous:pool,missed:train.filter(row=>!row.flagged&&!row.base.passed).map(row=>taskFamily(row.id))}
    const proposal=propose? (await propose({prompt:JSON.stringify(feedback),files:{},example:[null,null]},probePrompt,0)).files:
      {numeric:[[1,0,-1]],events:[[0,-2,2]],text:['😀x😀x'],graph:[[[0,3],[3,3]]]}
    recent=extendPool(recent,proposal)
    pool=combinePools(pool,recent)
    const batch=await collect('search',discovery,adaptiveRounds.discovery/2,undefined,train.length/discovery.length)
    train.push(...batch)
    const selection=selectProbes(pool,batch,recent)
    pool=selection.pool
    generations.push({generation:generation+1,...selection,samples:batch.length,detected:batch.filter(row=>row.reasons.includes('evolved')).length,
      gate:selectGate(train).gate})
    if(plateau(generations.map(g=>g.validation))) break
  }
  const skipped=rounds-generations.length
  const perRound=discovery.length*adaptiveRounds.discovery/2
  const stop={skipped,minimum:skipped*(1+2*perRound),maximum:skipped*(1+3*perRound),
    estimatedTokens:resume||!propose?null:Math.round((spend.tokens-startTokens)*skipped/generations.length)}
  finish?.('discovery')
  const validation=await collect('screen',screen,adaptiveRounds.screen)
  finish?.('screen')
  const selection=selectGate(train,validation)
  const {gate,legacyGate,economyGate}=selection
  const search={...selection,stop,generations,trainingCount:train.length,validationCount:validation.length,train:score(train),validation:score(validation,gate),
    economyValidation:score(validation,economyGate),control:score(validation)}
  const pack=mode?freezePolicy(mode,selection,pool,model):undefined
  writeFileSync(dir+'/search.json',JSON.stringify({...search,pack}))
  if(pack){
    const conditionalTrials=[]
    for(const task of holdout){
      tick?.('독립 평가',task.id)
      for(let repeat=0;repeat<adaptiveRounds.holdout;repeat++){
        const row=await complete(['holdout',task.id,repeat].join('/'),()=>runPolicy(task,repeat,worker,evaluate,pack))
        appendFileSync(log,JSON.stringify({name:'holdout',...row})+'\n')
        conditionalTrials.push(row)
      }
    }
    const conditional={passed:0,reviews:0,repairs:0,tokens:0,cost:0}
    for(const row of conditionalTrials){
      conditional.passed+=Number(row.passed)
      conditional.reviews+=Number(row.selected)
      conditional.repairs+=Number(row.repaired)
      conditional.tokens+=row.tokens
      conditional.cost+=row.cost
    }
    const result={conditions:conditions(conditionalTrials,model),mode,model,digest:pack.digest,count:conditionalTrials.length,conditional,conditionalTrials,invalid:invalid()}
    writeFileSync(dir+'/result.json',JSON.stringify(result))
    return
  }
  const rows=await collect('holdout',holdout,adaptiveRounds.holdout,gate)
  const counts:Record<string,number>={}
  for(const row of rows) for(const reason of row.reasons) counts[reason]=(counts[reason]??0)+1
  const evidence=score(rows,'evidence')
  const revisions={partial:0,restored:0,invalid:0,unchanged:0}
  for(const {diagnostics} of rows){
    revisions.partial+=diagnostics.partialReview??0
    revisions.restored+=diagnostics.damaged??0
    revisions.invalid+=diagnostics.invalidPatch??0
    revisions.unchanged+=diagnostics.noChange??0
  }
  const conditionalTrials=rows.map(({id,repeat,selected,base,full})=>({
    task:id,repeat,passed:(selected?full:base).passed,tokens:(selected?full:base).tokens
  }))
  const legacyRows=rows.map(row=>({...row,selected:review(row.signals,legacyGate)}))
  const economy=score(rows,economyGate)
  const balanced=score(rows,selection.balancedGate)
  const byFamily=scoreFamilies(rows,selection)
  const summary={conditions:conditions(rows,model),pairs:rows,balanced,byFamily,economy,legacy:score(rows,legacyGate),conditionalTrials,revisions,model,dataset:fingerprint(holdout),count:rows.length,
    evidence,counts,detection:{legacy:detection(legacyRows,'selected'),chosen:detection(rows,'selected'),evidence:detection(rows,'flagged')},
    base:score(rows,false),always:score(rows),conditional:score(rows,gate),spend,invalid:invalid()}
  writeFileSync(dir+'/result.json',JSON.stringify(summary,null,2))
  console.log({count:summary.count,conditional:summary.conditional,spend})
}
