import { compile,type Workflow } from './workflow'
import { branches } from './workflow-run'
import { strategies } from './strategy'

export type Genome = {prompts:string[]; review:boolean; routes?:Route[]}
type Route={start:'solve'|'specify'|'inspect'|'hypothesize';steps:('review'|'repair'|'finalize')[]}
function routes(g:Genome):Route[] {
  return g.routes??g.prompts.map(()=>({start:'solve',steps:g.review?['review']:[]}))
}
export function materialize(g:Genome):Workflow {
  if (!g.routes) return branches(g.prompts,g.review)
  if (!Array.isArray(g.routes)||g.routes.length!==g.prompts.length) throw Error('Invalid routes')
  const nodes:Workflow['nodes']=[]
  const from=g.routes.map(({start,steps},i)=>{
    if (!['solve','specify','inspect','hypothesize'].includes(start)||!Array.isArray(steps)||steps.length>2||
        new Set(steps).size!==steps.length||steps.some(s=>!['review','repair','finalize'].includes(s))) throw Error('Invalid route')
    nodes.push({kind:start,from:[],instruction:g.prompts[i]})
    for (const kind of steps) {
      if (kind==='repair') nodes.push({kind:'probe',from:[nodes.length-1]})
      nodes.push({kind,from:[nodes.length-1],...(kind==='review'?{instruction:'Find a counterexample and correct any defect. Preserve valid behavior.'}:{})})
    }
    nodes.push({kind:'test',from:[nodes.length-1]})
    return nodes.length-1
  })
  const flow:Workflow={schema:1,nodes:[...nodes,{kind:'select',from}]}
  compile(flow)
  return flow
}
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
  if (prompts.length>1) prompts.forEach((_,i)=>edits.push({prompts:prompts.filter((_,j)=>j!==i),review}))
  const paths=routes(parent)
  paths.forEach((path,i)=>{
    const vary=(route:Route)=>edits.push({...parent,routes:paths.map((r,j)=>j===i?route:r)})
    for (const start of ['inspect','specify','hypothesize','solve'] as const) vary({...path,start})
    if(path.steps.length<2) for(const step of ['repair','finalize','review'] as const) vary({...path,steps:[...path.steps,step]})
    path.steps.forEach((_,k)=>vary({...path,steps:path.steps.filter((_,j)=>j!==k)}))
    vary(routes(partner)[0])
  })
  if(prompts.length<4) edits.push({...parent,prompts:[...prompts,partner.prompts[0]],routes:[...paths,routes(partner)[0]]})
  return edits.filter(valid)
}
export type Score = {failures?:Record<string,number>;pruned?:boolean; passed:number; cost:number}
export async function searchFlows(score:(flow:Workflow)=>Promise<Score>,limit=10,seed:Genome={prompts:[''],review:false},suggest?:(parent:Genome,score:Score)=>Promise<unknown>) {
  const history:{genome:Genome; hash:string; score:Score; parent?:string}[] = []
  const ranked = () => [...history].sort((a,b)=>b.score.passed-a.score.passed || a.score.cost-b.score.cost)
  for (let i=0;i<limit;i++) {
    const order = ranked()
    let next:Genome|undefined = i===0 ? seed : undefined
    let parent:string|undefined
    if (suggest && i%2===1) {
      const idea=await suggest(order[0].genome,order[0].score) as Genome
      if (idea && typeof idea.review==='boolean' && Array.isArray(idea.prompts) &&
          idea.prompts.length>=1 && idea.prompts.length<=4 &&
          idea.prompts.every(p=>typeof p==='string' && p.length<=768) &&
          valid(idea) && !history.some(h=>h.hash===compile(materialize(idea)))) {
        next={prompts:idea.prompts,review:idea.review,routes:idea.routes?.map(({start,steps})=>({start,steps}))}
        parent=order[0].hash
      }
    }
    for (const item of order) {
      if (next) break
      next = mutations(item.genome,(order[1]??item).genome).find(g=>{
        const hash = compile(materialize(g))
        return !history.some(row=>row.hash===hash)
      })
      if (next) { parent=item.hash; break }
    }
    if (!next) break
    const flow = materialize(next)
    history.push({genome:next,hash:compile(flow),score:await score(flow),parent})
  }
  const winner = ranked()[0]
  const effects = []
  for (const edit of mutations(winner.genome,seed)) {
    if (!(edit.prompts.length<winner.genome.prompts.length || (winner.genome.review && !edit.review))) continue
    const variant = materialize(edit)
    const hash = compile(variant)
    const other = history.find(item=>item.hash===hash)?.score ?? await score(variant)
    if (other.pruned) continue
    effects.push({hash,passes:winner.score.passed-other.passed,cost:winner.score.cost-other.cost})
  }
  const complete=history.filter(h=>!h.score.pruned)
  const frontier=complete.filter(a=>!complete.some(b=>b.score.passed>=a.score.passed && b.score.cost<=a.score.cost &&
    (b.score.passed>a.score.passed || b.score.cost<a.score.cost))).map(h=>h.hash)
  return {history,winner,effects,frontier}
}
