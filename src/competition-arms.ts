// Persisted identifiers and the order used by existing competition reports.
const standard = ['A','B','C','D','E','F','G'] as const
const extended = [...standard,'H','I','J'] as const
export type ArmId = typeof extended[number]
export const baselines = ['A','B'] as const
export const candidate = 'E'
export const rolloutArms = [...baselines,candidate].join('')

export function armIds(controls=false) {
  return controls ? extended : standard
}

export function armRate(scores:{id?:string;rate:number}[],id:ArmId) {
  const score=scores.find(row=>row.id===id) ?? scores[extended.indexOf(id)]
  return score.rate
}
