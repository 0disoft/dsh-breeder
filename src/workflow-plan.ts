import { compile,type ReviewCondition,type Workflow } from './workflow'

export type Genome = {prompts:string[]; review:boolean; routes?:Route[]}
export type Route={when?:ReviewCondition;start:'solve'|'specify'|'inspect'|'hypothesize';steps:('review'|'repair'|'finalize')[]}
export function routes(g:Genome):Route[] {
  return g.routes??g.prompts.map(()=>({start:'solve',steps:g.review?['review']:[]}))
}
export function materialize(g:Genome):Workflow {
  if (g.routes!==undefined && (!Array.isArray(g.routes)||g.routes.length!==g.prompts.length)) throw Error('Invalid routes')
  const nodes:Workflow['nodes']=[]
  const from=routes(g).map(({start,steps,when},i)=>{
    if (!['solve','specify','inspect','hypothesize'].includes(start)||!Array.isArray(steps)||steps.length>2||
        new Set(steps).size!==steps.length||steps.some(s=>!['review','repair','finalize'].includes(s))) throw Error('Invalid route')
    if(when!==undefined && (!steps.includes('review') || !['failure','evidence'].includes(when))) throw Error('Invalid review condition')
    nodes.push({kind:start,from:[],instruction:g.prompts[i]})
    for (const kind of steps) {
      if (kind==='repair') nodes.push({kind:'probe',from:[nodes.length-1]})
      nodes.push({kind,from:[nodes.length-1],...(kind==='review'?{...(when?{when}:{}),instruction:'Find a counterexample and correct any defect. Preserve valid behavior.'}:{})})
    }
    nodes.push({kind:'test',from:[nodes.length-1]})
    return nodes.length-1
  })
  const flow:Workflow={schema:1,nodes:[...nodes,{kind:'select',from}]}
  if (g.routes!==undefined) compile(flow)
  return flow
}

export function branches(instructions:string[],review=false):Workflow {
  return materialize({prompts:instructions,review})
}
