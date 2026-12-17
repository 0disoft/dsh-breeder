import { compile,type Workflow } from './workflow'
import { materialize, routes, type Genome, type Route } from './workflow-plan'
import { strategies } from './strategy'

export { materialize, type Genome } from './workflow-plan'

function valid(g:Genome) {
  try {materialize(g);return true} catch {return false}
}
export function mutations(parent:Genome,partner:Genome) {
  const {prompts,review} = parent
  const edits:Genome[] = [{prompts,review:!review},{prompts:[...prompts].reverse(),review}]
  for (const prompt of [strategies.full,strategies.boundary,strategies.combined,...partner.prompts]) {
    if (prompts.includes(prompt)) continue
    edits.push({prompts:[prompt,...prompts.slice(1)],review})
    if (prompts.length<4) edits.push({prompts:[...prompts,prompt],review})
  }
  if (prompts.length>1) prompts.forEach((_,i)=>edits.push({
    prompts:prompts.filter((_,j)=>j!==i),
    review,
    routes:parent.routes?.filter((_,j)=>j!==i)
  }))
  const paths=routes(parent)
  paths.forEach((path,i)=>{
    const vary=(route:Route)=>edits.push({...parent,routes:paths.map((r,j)=>j===i?route:r)})
    for (const start of ['inspect','specify','hypothesize','solve'] as const) vary({...path,start})
    if(path.steps.length<2) for(const step of ['repair','finalize','review'] as const) vary({...path,steps:[...path.steps,step]})
    path.steps.forEach((_,k)=>vary({...path,steps:path.steps.filter((_,j)=>j!==k)}))
    vary(routes(partner)[0])
  })
  if(prompts.length<4) edits.push({...parent,prompts:[...prompts,partner.prompts[0]],routes:[...paths,routes(partner)[0]]})
  for(const when of ['failure','evidence'] as const){
    const first=paths[0]
    if(!first) continue
    const conditional:Route={start:first.start,steps:['review'],when}
    edits.splice(1,0,{...parent,review:true,routes:[conditional,...paths.slice(1)]})
    edits.push({...parent,review:true,routes:[{...conditional,steps:['review','repair']},...paths.slice(1)]})
  }
  const options=edits.filter(valid)
  const probe=options.findIndex(g=>g.prompts.length>=prompts.length && g.routes?.some(r=>r.steps.includes('repair')))
  if(probe>3) options.splice(3,0,...options.splice(probe,1))
  return options
}
export type Score = {regressions?:number; evaluated?:number; failures?:Record<string,number>;pruned?:boolean; passed:number; cost:number}
export type Selection={mode:'quality'|'balanced'|'economy';percent?:number}
export function validateSelection(value:Selection){
  if(!value || !['quality','balanced','economy'].includes(value.mode) ||
    (value.mode!=='quality' && (typeof value.percent!=='number'||!Number.isFinite(value.percent)||value.percent<0||value.percent>100)))
    throw Error('선발 정책과 백분율을 확인하세요.')
}
type Candidate={genome:Genome;hash:string;score:Score;parent?:string;inheritance?:{parent:string;branch:number}[]}

function dominates(a:Score,b:Score){
  const left=a.regressions??0,right=b.regressions??0
  return a.passed>=b.passed && a.cost<=b.cost && left<=right &&
    (a.passed>b.passed || a.cost<b.cost || left<right)
}

// Keep the instruction, start operation and conditional steps together.
function crossover(pool:Candidate[],history:Candidate[]){
  const seen=new Set(history.map(row=>row.hash))
  for(const left of pool){
    for(const right of pool){
      if(left===right) continue
      const branches=[left,right].map(candidate=>routes(candidate.genome).map((route,branch)=>({
        prompt:candidate.genome.prompts[branch],route,source:{parent:candidate.hash,branch}
      })))
      for(const donor of branches[1]){
        const kept=branches[0].filter(b=>b.prompt!==donor.prompt ||
          JSON.stringify(b.route)!==JSON.stringify(donor.route)).slice(0,3)
        if(!kept.length) continue
        const child=[...kept,donor]
        const genome:Genome={prompts:child.map(b=>b.prompt),routes:child.map(b=>structuredClone(b.route)),
          review:child.some(b=>b.route.steps.includes('review'))}
        if(!valid(genome)||seen.has(compile(materialize(genome)))) continue
        return {genome,inheritance:child.map(b=>b.source)}
      }
    }
  }
}

export async function searchFlows(score:(flow:Workflow)=>Promise<Score>,limit=10,seed:Genome={prompts:[''],review:false},suggest?:(parent:Genome,score:Score)=>Promise<unknown>,selection:Selection={mode:'quality'},total=0) {
  validateSelection(selection)
  if(selection.mode!=='quality' && (!Number.isSafeInteger(total)||total<1)) throw Error('Missing discovery size')
  const history:Candidate[] = []
  const ranked = () => history.filter(h=>!h.score.pruned).sort((a,b)=>b.score.passed-a.score.passed || a.score.cost-b.score.cost)
  function survivors() {
    const all=ranked()
    return all.filter(a=>!all.some(b=>dominates(b.score,a.score)))
  }
  for (let i=0;i<limit;i++) {
    const pool=survivors()
    const offset=i%Math.max(1,pool.length)
    const order=[...pool.slice(offset),...pool.slice(0,offset),...ranked().filter(h=>!pool.includes(h))]
    let next:Genome|undefined = i===0 ? seed : undefined
    let parent:string|undefined
    const child=i%4===2 ? crossover(order.slice(0,pool.length),history):undefined
    if(child){
      next=child.genome
      parent=child.inheritance[0].parent
    }
    if (suggest && i%2===1) {
      const idea=await suggest(order[0].genome,order[0].score) as Genome
      if (idea && typeof idea.review==='boolean' && Array.isArray(idea.prompts) &&
          idea.prompts.length>=1 && idea.prompts.length<=4 &&
          idea.prompts.every(p=>typeof p==='string' && p.length<=768) &&
          valid(idea) && !history.some(h=>h.hash===compile(materialize(idea)))) {
        next={prompts:idea.prompts,review:idea.review,routes:idea.routes?.map(({start,steps,when})=>({start,steps,...(when?{when}:{})}))}
        parent=order[0].hash
      }
    }
    for (const item of order) {
      if (next) break
      next = mutations(item.genome,item.genome).find(g=>{
        const hash = compile(materialize(g))
        return !history.some(row=>row.hash===hash)
      })
      if (next) { parent=item.hash; break }
    }
    if (!next) break
    const flow = materialize(next)
    history.push({genome:next,hash:compile(flow),score:await score(flow),parent,inheritance:child?.inheritance})
  }
  const complete=ranked()
  if(!complete.length) throw Error('완료한 후보가 없어요.')
  const best=complete[0].score.passed
  const percent=selection.percent??0
  const eligible=complete.filter(({score})=>selection.mode==='quality'?score.passed===best:
    selection.mode==='balanced'?(best-score.passed)*100<=percent*total:score.passed*100>=percent*total)
  if(!eligible.length) throw Error('품질 하한을 만족하는 후보가 없어요.')
  const risk=(row:Candidate)=>row.score.regressions??0
  const winner=eligible.sort((a,b)=>
    (selection.mode==='economy'?0:risk(a)-risk(b)) ||
    a.score.cost-b.score.cost || b.score.passed-a.score.passed || risk(a)-risk(b))[0]
  const effects = []
  for (const edit of mutations(winner.genome,seed)) {
    if (!(edit.prompts.length<winner.genome.prompts.length || (winner.genome.review && !edit.review))) continue
    const variant = materialize(edit)
    const hash = compile(variant)
    const other = history.find(item=>item.hash===hash)?.score ?? await score(variant)
    if (other.pruned) continue
    effects.push({hash,passes:winner.score.passed-other.passed,cost:winner.score.cost-other.cost})
  }
  const frontier=survivors().map(h=>h.hash)
  return {history,winner,effects,frontier,selection}
}

// At each promotion boundary, give the candidate every remaining win at zero cost.
export function dominated(evaluated:number,total:number,passed:number,cost:number,completed:Score[],regressions=0) {
  if(evaluated===total || ![Math.ceil(total/3),Math.ceil(total*2/3)].includes(evaluated)) return false
  const ceiling=passed+total-evaluated
  return completed.some(row=>dominates(row,{passed:ceiling,cost,regressions}))
}
