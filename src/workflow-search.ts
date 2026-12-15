import { compile,type Workflow } from './workflow'
import { branches } from './workflow-run'
import { strategies } from './strategy'

export type Genome = {prompts:string[]; review:boolean}
export function mutations(parent:Genome,partner:Genome) {
  const {prompts,review} = parent
  const edits:Genome[] = [{prompts,review:!review},{prompts:[...prompts].reverse(),review}]
  for (const prompt of [strategies.full,strategies.boundary,strategies.combined,...partner.prompts]) {
    if (prompts.includes(prompt)) continue
    edits.push({prompts:[prompt,...prompts.slice(1)],review})
    if (prompts.length<4) edits.push({prompts:[...prompts,prompt],review})
  }
  if (prompts.length>1) prompts.forEach((_,i)=>edits.push({prompts:prompts.filter((_,j)=>j!==i),review}))
  return edits
}
export type Score = {pruned?:boolean; passed:number; cost:number}
export async function searchFlows(score:(flow:Workflow)=>Promise<Score>,limit=10,seed:Genome={prompts:[''],review:false}) {
  const history:{genome:Genome; hash:string; score:Score; parent?:string}[] = []
  const ranked = () => [...history].sort((a,b)=>b.score.passed-a.score.passed || a.score.cost-b.score.cost)
  for (let i=0;i<limit;i++) {
    const order = ranked()
    let next:Genome|undefined = i===0 ? seed : undefined
    let parent:string|undefined
    for (const item of order) {
      next = mutations(item.genome,(order[1]??item).genome).find(g=>{
        const hash = compile(branches(g.prompts,g.review))
        return !history.some(row=>row.hash===hash)
      })
      if (next) { parent=item.hash; break }
    }
    if (!next) break
    const flow = branches(next.prompts,next.review)
    history.push({genome:next,hash:compile(flow),score:await score(flow),parent})
  }
  const winner = ranked()[0]
  const effects = []
  for (const edit of mutations(winner.genome,seed)) {
    if (!(edit.prompts.length<winner.genome.prompts.length || (winner.genome.review && !edit.review))) continue
    const variant = branches(edit.prompts,edit.review)
    const hash = compile(variant)
    const other = history.find(item=>item.hash===hash)?.score ?? await score(variant)
    if (other.pruned) continue
    effects.push({hash,passes:winner.score.passed-other.passed,cost:winner.score.cost-other.cost})
  }
  return {history,winner,effects}
}
