import type {Task} from './workflow'
import type {Check} from './graders'

// Trusted reference functions generate the private cases locally. Never send them to a model.
function task(id:string,prompt:string,example:Check,inputs:unknown[],body:string,helper='return x',broken='return x'):Task {
  const files=(solve:string,rule:string)=>({
    'rule.js':'function rule(x){'+rule+'}',
    'solution.js':'function solve(x){'+solve+'}'
  })
  const reference=new Function('x',files(body,helper)['rule.js']+';if(Object.hasOwn(x,"probe"))return rule(x.probe);'+body)
  const checks:Check[]=inputs.map(x=>[x,reference(structuredClone(x))])
  return {id,prompt:prompt+' Plain JS, shared scope. Implement solve(x) and rule(x) in their respective files. For {probe:v} solve must return rule(v). Preserve solve(null) = null.',
    files:files('if(x===null)return null;'+broken,'return null'),
    answer:files('if(x===null)return null;if(Object.hasOwn(x,"probe"))return rule(x.probe);'+body,helper),
    example,checks:[...checks,[null,null,'preserves@1']]}
}

export const discovery=[
  task('weighted-bookings','Input [start,end,value] jobs with positive duration. Choose non-overlapping jobs (touch allowed), maximize value then minimize count then lexicographically smallest chronological sequence of original numeric indices. Return indices. rule sorts a single pair of numbers ascending.',
    [[[2,4,4],[0,2,3],[0,4,6]],[1,0]],
    [[],[[0,2,0]],[[0,2,2],[1,3,2]],[[1,2,1],[2,4,3],[1,4,4]],[[3,4,9],[0,3,-1],[1,2,3]],{probe:[12,2]}],
    `let best=[],val=0;function walk(end,ids,v){if(v>val||v===val&&(ids.length<best.length||ids.length===best.length&&ids.find((a,i)=>a!==best[i])<best[ids.findIndex((a,i)=>a!==best[i])])){val=v;best=ids}x.forEach(([a,b,w],i)=>{if(a>=end)walk(b,[...ids,i],v+w)})}walk(-Infinity,[],0);return best`,'return x.sort((a,b)=>a-b)'),
  task('window-count','Input [time,key] arrivals in time order. Accept at most two per key AND three globally in (time-5,time], counting only accepted events including earlier ties. Return accepted zero-based indices. rule normalizes keys by trimming then lowercasing.',
    [[[0,'a'],[1,'A'],[1,'a'],[5,'a']],[0,1,3]],
    [[],[[0,' a'],[0,'A'],[0,'a '],[0,'B'],[0,'c'],[5,'C']],[[1,'a'],[2,'b'],[3,'c'],[5,'d'],[6,'d'],[6,'e']],[[0,'a'],[0,'a'],[3,'a'],[5,'a'],[6,'a']],{probe:' A '}],
    `const ids=[];x.forEach(([t,k],i)=>{const active=ids.filter(j=>x[j][0]>t-5);if(active.length<3&&active.filter(j=>rule(x[j][1])===rule(k)).length<2)ids.push(i)});return ids`,'return x.trim().toLowerCase()'),
  task('line-diff','Transform first string to second with minimum insert/delete count. Return full operation list as strings =c, -c, +c. At each step among optimal continuations prefer keep, delete, insert, in order. rule splits string into Unicode code points.',
    [['ab','ba'],['-a','=b','+a']],
    [['','a'],['a',''],['abb','bab'],['🍎ab','b🍎'],['aab','aba'],{probe:'A🍎'}],
    `const [a,b]=x.map(rule);function f(i,j){if(i===a.length)return b.slice(j).map(c=>'+'+c);if(j===b.length)return a.slice(i).map(c=>'-'+c);if(a[i]===b[j])return ['='+a[i],...f(i+1,j+1)];const d=['-'+a[i],...f(i+1,j)],s=['+'+b[j],...f(i,j+1)];return d.length<=s.length?d:s}return f(0,0)`,'return [...x]'),
  task('ledger','Input [id,delta] events starting at 0. Skip accepted ids. Reject changes making balance negative without consuming id. String delta means undo an earlier active numeric event of that id, at most once and only if affordable; undo cannot itself be undone. Return [balance,accepted ids]. rule negates a number.',
    [[['a',5],['b',-4],['c','a']],[1,['a','b']]],
    [[['a',-2],['b',2],['a',-2],['c','a'],['d','a']],[['a',3],['b','a'],['c','b']],[['a',0],['a',4],['b','a']],[],{probe:-5}],
    `let n=0;const ids=new Set(),m=new Map();for(const [k,d] of x){if(ids.has(k))continue;const rev=typeof d==='string';if(rev&&!m.has(d))continue;const v=rev?rule(m.get(d)):d;if(n+v<0)continue;n+=v;ids.add(k);if(rev)m.delete(d);else m.set(k,v)}return [n,[...ids]]`,'return -x')
]

export const screen=[
  task('batching','Input positive integer sizes. Greedily pack consecutive items into batches of total <=10. Oversized items form a singleton. Return batches of original sizes. rule says whether a size exceeds 10.',
    [[4,6,12,1],[[4,6],[12],[1]]],[[],[10,10],[1,11,12,1],[3,3,4,1],{probe:10},{probe:11}],
    'let a=[],n=0;for(const v of x){if(!a.length||n+v>10){a.push([]);n=0}a.at(-1).push(v);n+=v}return a','return x>10')
]

export const adaptiveDiscovery=[...discovery,
  task('prefix-peaks','Return indices of strict new maxima of running sums, starting with maximum 0. rule returns absolute value.',
    [[2,-1,1,3],[0,3]],[[],[-2,1,2],[0,3,0],[3,-5,8],{probe:-4}],
    'let s=0,m=0;return x.flatMap((v,i)=>{s+=v;if(s<=m)return [];m=s;return [i]})','return Math.abs(x)'),
  task('unicode-runs','Encode consecutive equal Unicode code points as [character,count] pairs. rule counts code points.',
    ['😀😀a',[['😀',2],['a',1]]],['','aabbba','😀x😀','  ',{probe:'😀a'}],
    'const r=[];for(const c of x){if(r.at(-1)?.[0]===c)r.at(-1)[1]++;else r.push([c,1])}return r','return [...x].length'),
  task('reach-zero','Given directed edges [u,v], return vertices reachable from 0 including itself, sorted numerically. rule reverses a pair.',
    [[[2,3],[0,2]],[0,2,3]],[[],[[1,0]],[[0,10],[0,2],[2,0]],{probe:[2,1]}],
    'const seen=new Set([0]);for(const u of seen)for(const [a,b] of x)if(a===u)seen.add(b);return [...seen].sort((a,b)=>a-b)','return [x[1],x[0]]'),
  task('active-ids','Positive events activate an ID, negative events remove its absolute ID. Ignore zero. Return active counts after each event. rule negates a number.',
    [[2,2,-2],[1,1,0]],[[],[0,2,-3,3,-2],[-1,1,0],{probe:8}],
    'const s=new Set();return x.map(v=>{if(v>0)s.add(v);else s.delete(-v);return s.size})','return -x')
]
export const adaptiveScreen=[...screen,
  task('odd-counts','Return integers with odd frequency sorted ascending. rule doubles an integer.',
    [[3,2,3,1],[1,2]],[[],[10,2,-1],[2,2,2],{probe:-2}],
    'const s=new Set();for(const v of x)if(!s.delete(v))s.add(v);return [...s].sort((a,b)=>a-b)','return x*2'),
  task('unique-points','Return distinct Unicode code points in first appearance order. rule returns the first point or empty string.',
    ['😀b😀',['😀','b']],['','abcba','  😀 ',{probe:'😀a'}],
    'return [...new Set(x)]','return [...x][0]??""'),
  task('mutual-links','Return sorted numeric vertex IDs in reciprocal directed edges, excluding self loops. rule sums an edge pair.',
    [[[1,2],[2,1],[3,3]],[1,2]],[[],[[2,10],[10,2]],[[1,1],[1,2]],{probe:[2,3]}],
    'return [...new Set(x.filter(([a,b])=>a!==b&&x.some(([u,v])=>u===b&&v===a)).map(e=>e[0]))].sort((a,b)=>a-b)','return x[0]+x[1]')
]

export const holdout:Task[]=[]

const samples=[[],[0],[2,2,2],[-3,-1,-2],[1,2,-3,1,0],[10,-4,6,0,-2,3],[2,-1,2,-1],[0,0,0],[1,3,2,4,2],[3,-5,-2,7,0,-1]]
const words=['','a','aaaa','bananas','ABba','a😀😀a','ab#ba','aaabacaa','abacaba','cabbaad']
function numeric(id:string,prompt:string,example:Check,body:string){
  return task(id,prompt+' Input is an integer array of length <=10. Indices zero-based. rule returns nonnegative remainder mod 3.',example,[...samples,{probe:-5}],body,'return (x%3+3)%3')
}
function stringCase(id:string,prompt:string,example:Check,body:string){
  return task(id,prompt+' Input is a string of <=12 Unicode code points. Case sensitive. Index by code point. rule returns the code point count.',example,[...words,{probe:'💡a'}],'const a=[...x];'+body,'return [...x].length')
}
holdout.push(
  numeric('ring-gain','Max sum on nonempty circular contiguous span, length <= n. Return [sum,start,length], prefer shorter then smaller start on ties. Empty returns null.',
    [[5,-8,4],[9,2,2]],`let b=null;for(let i=0;i<x.length;i++){let s=0;for(let j=1;j<=x.length;j++){s+=x[(i+j-1)%x.length];if(!b||s>b[0]||s===b[0]&&j<b[2])b=[s,i,j]}}return b`),
  numeric('smooth-cut','Delete exactly one element. Minimize sum of absolute differences of adjacent survivors. Return all minimizing indices. Empty gives [].',
    [[1,20,2],[1]],`const costs=x.map((_,i)=>x.filter((_,j)=>i!==j).reduce((v,y,j,a)=>v+(j?Math.abs(y-a[j-1]):0),0));return costs.flatMap((v,i)=>v===Math.min(...costs)?[i]:[])`),
  numeric('increasing-paths','Return [length,count] of longest strictly increasing subsequences with adjacent chosen values differing by at most 3. Distinct index sequences count separately. Empty gives [0,1].',
    [[1,2,2,3],[3,2]],`let best=0,n=0;function walk(i,v,k){if(k>best){best=k;n=0}if(k===best)n++;for(let j=i;j<x.length;j++)if(!k||x[j]>v&&x[j]-v<=3)walk(j+1,x[j],k+1)}walk(0,0,0);return [best,n]`),
  numeric('balanced-split','Split into two nonempty unlabeled subsets by index, sizes differ by at most one. Return [min absolute sum difference, number of optimal partitions]. Return null if impossible.',
    [[1,1,1,1],[0,3]],`if(x.length<2)return null;let best=Infinity,n=0;for(let m=1;m<(1<<x.length)-1;m+=2){let size=0,s=0;x.forEach((v,i)=>{if(m>>i&1){size++;s+=v}else s-=v});if(Math.abs(2*size-x.length)>1)continue;let d=Math.abs(s);if(d<best){best=d;n=0}if(d===best)n++}return [best,n]`),
  numeric('pair-distance','For each position find nearest strictly larger value on a circle in either direction. Return chosen indices, ties prefer clockwise (increasing index), -1 if none.',
    [[4,1,3],[-1,2,0]],`const n=x.length;return x.map((v,i)=>{for(let j=1;j<n;j++)for(const k of [(i+j)%n,(i-j+n)%n])if(x[k]>v)return k;return -1})`),
  numeric('paint-blocks','Partition into contiguous blocks of size 1..3. Cost per block is range (max minus min) plus 2. Return [min total cost, number of minimum partitions]. Empty gives [0,1].',
    [[0,1,4],[5,1]],`function f(i){if(i===x.length)return [0,1];let b=Infinity,n=0;for(let j=i+1;j<=Math.min(i+3,x.length);j++){const y=x.slice(i,j),[c,k]=f(j),d=c+Math.max(...y)-Math.min(...y)+2;if(d<b){b=d;n=0}if(d===b)n+=k}return [b,n]}return f(0)`),
  numeric('min-product','For each nonempty contiguous slice multiply its sum by its minimum. Return [largest product,number of attaining slices]. Empty gives null.',
    [[-2,1],[4,1]],`if(!x.length)return null;let v=[];x.forEach((_,i)=>{for(let j=i+1;j<=x.length;j++){const y=x.slice(i,j);v.push(y.reduce((a,b)=>a+b)*Math.min(...y))}});return [Math.max(...v),v.filter(a=>a===Math.max(...v)).length]`),
  numeric('cooldown','Prices including negatives. Max profit with at most two completed trades, one share at a time. Buy before sell, wait at least one full idle day after a sale. Each sale costs 1. Return [profit,min trades at that profit].',
    [[1,5,0,1,6],[7,2]],`let b=[0,0];function f(i,p,k){if(p>b[0]||p===b[0]&&k<b[1])b=[p,k];if(k<2)for(let j=i;j<x.length;j++)for(let l=j+1;l<x.length;l++)f(l+2,p+x[l]-x[j]-1,k+1)}f(0,0,0);return b`),
  numeric('mod-window','Longest nonempty contiguous slice with sum divisible by 3 and at most two distinct values. Return all [start,endExclusive] ties sorted by start. No slice gives [].',
    [[1,2,1],[[0,2],[1,3]]],`let best=0,out=[];for(let i=0;i<x.length;i++)for(let j=i+1;j<=x.length;j++){let a=x.slice(i,j);if(new Set(a).size>2||rule(a.reduce((a,b)=>a+b)))continue;if(j-i>best){out=[];best=j-i}if(j-i===best)out.push([i,j])}return out`),
  numeric('rank-stream','Return the lower median for every trailing window of up to four values ending at each index. Ignore zeros, retain duplicates. Empty filtered window gives null.',
    [[0,4,1,8,0],[null,4,1,4,4]],`return x.map((_,i)=>{const a=x.slice(Math.max(i-3,0),i+1).filter(Boolean).sort((a,b)=>a-b);return a[Math.floor((a.length-1)/2)]??null})`),
  stringCase('pal-cut','Return [minimum number of nonempty palindromic pieces,number of such partitions]. Empty gives [0,1].',
    ['abab',[2,2]],`function f(i){if(i===a.length)return [0,1];let b=Infinity,n=0;for(let j=i+1;j<=a.length;j++){const y=a.slice(i,j);if(y.join('')!==y.reverse().join(''))continue;const [d,k]=f(j);if(d+1<b){b=d+1;n=0}if(d+1===b)n+=k}return [b,n]}return f(0)`),
  stringCase('nonoverlap','Longest repeated substring with at least two non-overlapping occurrences. Return [substring,first start,second start]. Prefer smallest first then second. None gives null.',
    ['abcabc',['abc',0,3]],`for(let k=Math.floor(a.length/2);k;k--)for(let i=0;i+k<=a.length;i++)for(let j=i+k;j+k<=a.length;j++){const s=a.slice(i,i+k).join('');if(s===a.slice(j,j+k).join(''))return [s,i,j]}return null`),
  stringCase('one-swap','Count distinct strings reachable by exactly one swap of two different indices. Include original iff reachable.',
    ['aba',3],`const r=new Set();for(let i=0;i<a.length;i++)for(let j=0;j<i;j++){const b=a.slice();[b[i],b[j]]=[b[j],b[i]];r.add(b.join(''))}return r.size`),
  stringCase('rotation','Return [lexicographically smallest rotation by Unicode scalar values,all start indices for it in ascending order]. Empty returns ["",[]].',
    ['baba',['abab',[1,3]]],`let rows=a.map((_,i)=>[a.slice(i).concat(a.slice(0,i)),i]);rows.sort(([u],[v])=>{for(let i=0;i<u.length;i++)if(u[i]!==v[i])return u[i].codePointAt(0)-v[i].codePointAt(0);return 0});let s=rows[0]?.[0].join('')??'';return [s,rows.filter(([v])=>v.join('')===s).map(r=>r[1])]`),
  stringCase('erase-runs','Simultaneously delete every maximal run of at least two equal characters, repeat to stability. Return [remaining string,number of deletion rounds].',
    ['abbac',['c',2]],`let y=a,n=0;while(true){const z=y.filter((v,i)=>y[i-1]!==v&&y[i+1]!==v);if(z.length===y.length)return [y.join(''),n];n++;y=z}`),
  stringCase('distinct-cover','Shortest substring covering every distinct character of the input at least once. Return [length,all attaining starts sorted ascending]. Empty gives [0,[]].',
    ['aba',[2,[0,1]]],`for(let k=1;k<=a.length;k++){let r=[];for(let i=0;i+k<=a.length;i++)if(new Set(a.slice(i,i+k)).size===new Set(a).size)r.push(i);if(r.length)return [k,r]}return [0,[]]`),
  stringCase('prefix-borders','For each nonempty proper prefix that is also a suffix, return [length,number of occurrences anywhere including overlaps]. Sort by length.',
    ['aaa',[[1,3],[2,2]]],`let r=[];for(let k=1;k<a.length;k++){const p=a.slice(0,k).join('');if(p===a.slice(-k).join(''))r.push([k,a.filter((_,i)=>a.slice(i,i+k).join('')===p).length])}return r`),
  stringCase('edit-pal','List all indices in ascending order whose single deletion yields a palindrome. Empty string is a palindrome.',
    ['abca',[1,2]],`return a.flatMap((_,i)=>{const b=a.filter((_,j)=>j!==i);return b.join('')===b.reverse().join('')?[i]:[]})`),
  stringCase('alternating','Return longest subsequence alternating exactly two distinct symbols. Return [length,number of distinct optimal resulting strings], or [0,0].',
    ['aabb',[2,1]],`let n=0,s=new Set();for(let m=1;m<1<<a.length;m++){const b=a.filter((_,i)=>m>>i&1);if(new Set(b).size!==2||b.some((v,i)=>v===b[i-1]))continue;if(b.length>n){n=b.length;s.clear()}if(b.length===n)s.add(b.join(''))}return [n,s.size]`),
  stringCase('unique-token','For every index return length of shortest substring starting there occurring exactly once anywhere (overlaps count), or -1.',
    ['aba',[2,1,-1]],`return a.map((_,i)=>{for(let k=1;i+k<=a.length;k++){const b=a.slice(i,i+k).join('');if(a.filter((_,j)=>a.slice(j,j+k).join('')===b).length===1)return k}return -1})`)
)

const graphs=[[],[[0,0]],[[0,1],[1,2],[2,0],[2,3]],[[0,2],[0,1],[1,3],[2,3]],[[1,0],[2,3],[3,2]],[[0,1],[0,1],[1,2],[2,3]],[[0,3],[3,0],[1,2],[2,1]],[[3,2],[2,1],[1,0],[0,2]]]
function graph(id:string,prompt:string,example:Check,body:string){
  return task(id,prompt+' Directed graph on exactly vertices 0..3 given as [from,to] edges. Ignore duplicates. rule reverses an edge.',example,[...graphs,{probe:[1,3]}],
    'const V=[0,1,2,3],has=(a,b)=>x.some(([u,v])=>u===a&&v===b);'+body,'return [x[1],x[0]]')
}
const streams=[[],[1,1,1,2,3,1],[1,2,0,3,1,0,0],[1,-1,1,2,-2,3,1],[0,0,1,0,-1],[1,2,3,2,1,4,2,3],[1,2,-1,3,0,2,0,0,0],[2,-3,2,-2,-2,0]]
function stream(id:string,prompt:string,example:Check,body:string){
  return task(id,prompt+' Input is an integer event array. rule returns absolute value.',example,[...streams,{probe:-4}],body,'return Math.abs(x)')
}
holdout.push(
 graph('shortest-simple','Return [minimum edges,number of shortest distinct vertex paths] from 0 to 3 or null if unreachable.',
  [[[0,2],[2,3]],[2,1]],`let best=9,n=0;function go(p){const u=p.at(-1);if(u===3){if(p.length<best){best=p.length;n=0}if(p.length===best)n++;return}for(const v of V)if(has(u,v)&&!p.includes(v))go([...p,v])}go([0]);return n?[best-1,n]:null`),
 graph('cycle-members','Return sorted vertices lying on any directed cycle, including loops.',
  [[[0,1],[1,0],[1,3]],[0,1]],`function go(p){for(const v of V)if(has(p.at(-1),v)&&(v===p[0]||!p.includes(v)&&go([...p,v])))return true;return false}return V.filter(v=>go([v]))`),
 graph('topo-count','Return [number of topological orders,lexicographically first order]. Cycles including loops give [0,null].',
  [[[0,1],[1,2],[2,3]],[1,[0,1,2,3]]],`const out=[];function go(p){if(p.length===4)out.push(p);for(const v of V)if(!p.includes(v)&&V.every(u=>!has(u,v)||p.includes(u)))go([...p,v])}go([]);return [out.length,out[0]??null]`),
 graph('feedback','Find smallest vertex deletion set making the graph acyclic including removal of loops. Return [minimum size,number of minimum sets].',
  [[[0,1],[1,0]],[1,2]],`let b=5,n=0;for(let m=0;m<16;m++){const left=V.filter(v=>!(m>>v&1)),d=4-left.length;while(left.length){const i=left.findIndex(v=>left.every(u=>!has(u,v)));if(i<0)break;left.splice(i,1)}if(left.length)continue;if(d<b){b=d;n=0}if(d===b)n++}return [b,n]`),
 graph('dominators','Return sorted vertices present on every simple path from 0 to 3 including endpoints. If no path return [].',
  [[[0,3]],[0,3]],`function reach(p){return p.at(-1)===3||V.some(v=>!p.includes(v)&&has(p.at(-1),v)&&reach([...p,v]))}return reach([0])?V.filter(v=>v===0||!reach([v,0])):[]`),
 stream('lfu','Initially empty capacity 2 cache. Positive accesses insert on miss (frequency starts at 1), increment on hit; evict before inserting by least frequency then least recent access. Negative removes abs key. Zero halves all frequencies rounding up, preserving recency. Return [miss count,keys oldest access first].',
  [[1,2,1,3],[3,[1,3]]],`const m=new Map();let n=0;for(const v of x){if(!v){for(const [k,f] of m)m.set(k,Math.ceil(f/2));continue}if(v<0){m.delete(-v);continue}const f=m.get(v)||0;if(!f){n++;if(m.size===2)m.delete([...m].sort((a,b)=>a[1]-b[1])[0][0])}m.delete(v);m.set(v,f+1)}return [n,[...m.keys()]]`),
 stream('undo-redo','Positive appends value to list and clears redo history. Zero undoes most recent applied append. Negative redoes up to abs(value) undone appends in correct order. Return [list,remaining redo count].',
  [[1,2,0,-1],[[1,2],0]],`let a=[],b=[];for(let i of x){if(i>0){a.push(i);b=[]}else if(i===0){if(a.length)b.push(a.pop())}else while(i++<0&&b.length)a.push(b.pop())}return [a,b.length]`),
 stream('queue-aging','Positive enqueues a job with given priority, identified by zero-based index. Negative cancels oldest pending job with matching original priority abs(value). Zero serves highest current priority (base plus floor(age in events/2)), ties oldest. Return served indices, skipping idle events.',
  [[1,2,0,0],[0,1]],`let q=[],r=[];x.forEach((v,i)=>{if(v>0)q.push(i);else if(v<0){const j=q.findIndex(t=>x[t]===-v);if(j>=0)q.splice(j,1)}else if(q.length){const score=t=>x[t]+Math.floor((i-t)/2);const k=q.reduce((a,b)=>score(a)>=score(b)?a:b);r.push(k);q.splice(q.indexOf(k),1)}});return r`),
 stream('nested','Start total 0. Positive starts nested transaction and credits that amount. Zero commits innermost retaining its gains inside parent. Negative rolls back up to abs(value) innermost levels. Ignore unmatched operations. Roll back open transactions at end. Return [final total,peak tentative total].',
  [[1,2,0,-1],[0,3]],`let n=0,p=0,s=[];for(let v of x){if(v>0){s.push(n);n+=v;p=Math.max(p,n)}else if(!v)s.pop();else while(v++<0&&s.length)n=s.pop()}return [s[0]??n,p]`),
 stream('lease','Positive acquires key for three ticks if absent, ignored if active. Negative renews active abs key for three ticks from now. Zero advances one tick then expires due keys, breaking ties by key ascending. Return [expiry sequence,sorted active keys].',
  [[2,1,0,0,0],[[1,2],[]]],`let t=0,m=new Map(),a=[];for(let v of x){if(v===0){t++;for(const k of [...m.keys()].sort((a,b)=>a-b))if(m.get(k)<=t){a.push(k);m.delete(k)}}else if((v<0)===m.has(rule(v)))m.set(rule(v),t+3)}return [a,[...m.keys()].sort((a,b)=>a-b)]`)
)
