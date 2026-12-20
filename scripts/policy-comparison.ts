import {totals, type measure} from '../src/tool-evolution'

type Sample = ReturnType<typeof measure>
export type Attempt = {passed:boolean; tokens:number; elapsedMs:number}
export function needsThird(rows:Attempt[]) {
  return rows[0].passed !== rows[1].passed
}

export function summarize(rows:Attempt[]) {
  return {
    passed:rows.filter(row=>row.passed).length > rows.length/2,
    tokens:rows.reduce((n,row)=>n+row.tokens,0),
    elapsedMs:rows.reduce((n,row)=>n+row.elapsedMs,0),
  }
}

export type ReviewProtocol = 'paired-majority-v1' | 'fixed-three-v1'

export function checkRepetitions(a:Attempt[],b:Attempt[],protocol:ReviewProtocol='paired-majority-v1') {
  for (const rows of [a,b]) {
    if (!Array.isArray(rows) || ![2,3].includes(rows.length) ||
        rows.some(r=>!r || typeof r.passed!=='boolean' || !Number.isSafeInteger(r.tokens) || r.tokens<=0 ||
          !Number.isFinite(r.elapsedMs) || r.elapsedMs<=0)) throw Error('Invalid repeat observations')
  }
  const required=protocol==='fixed-three-v1' || needsThird(a) || needsThird(b) ? 3 : 2
  if (a.length!==required || b.length!==required) throw Error('Unmatched or unnecessary repetitions')
  if (a.filter(r=>r.passed).length>b.filter(r=>r.passed).length) throw Error('Lower candidate success rate')
}

// Compare each tool variant against the same design without the batching instruction.
export function screenTools(control:Sample[],variant:Sample[]) {
  const a=totals(control), b=totals(variant)
  const matched=control.length>0 && control.length===variant.length &&
    control.every((row,i)=>row.task===variant[i].task && (!row.complete || variant[i].complete))
  const faster=matched && b.complete===b.trials && a.complete===a.trials &&
    b.requests<=a.requests && b.actions<=a.actions && b.elapsedMs<a.elapsedMs &&
    (b.requests<a.requests || b.actions<a.actions) &&
    b.tokens!==null && a.tokens!==null && b.tokens<=a.tokens
  return {control:a,variant:b,faster,eligible:matched && (b.complete>a.complete || faster)}
}
