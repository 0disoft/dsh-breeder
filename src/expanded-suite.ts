import {harnessTasks} from './code-tasks'
import {discovery,screen,holdout} from './hard-suite'
import type {Task} from './workflow'
import type {Check} from './graders'

function fix(id:string,prompt:string,expression:string,example:Check,edge:Check,config?:string):Task {
  const source=(body:string):Record<string,string>=>({
    ...(config?{'config.js':config}:{}),'solution.js':'function solve(x){return '+body+'}'
  })
  return {id,prompt,example,checks:[edge],files:source(edge[2]==='preserves@1'?(id==='keep-tag'?'x[0]':'x'):'undefined'),answer:source(expression)}
}

export const additions=[
  fix('vat','Add configured tax, round to integer','Math.round(x*(1+tax))',[100,105],[12,13],'const tax=.05'),
  fix('slug','Lowercase words and join with configured separator','x.map(w=>w.toLowerCase()).join(sep)',[['A','B'],'a-b'],[[],''],'const sep="-"'),
  fix('redact','Replace all but last four characters with mask','mask.repeat(Math.max(0,x.length-4))+x.slice(-4)',['abcdef','**cdef'],['xy','xy'],'const mask="*"'),
  fix('chunks','Split array into groups of configured width','Array.from({length:Math.ceil(x.length/width)},(_,i)=>x.slice(i*width,(i+1)*width))',[[1,2,3],[[1,2],[3]]],[[],[]],'const width=2'),
  fix('prefix-key','Add prefix only if absent','x.startsWith(prefix)?x:prefix+x',['a','k:a'],['k:a','k:a'],'const prefix="k:"'),
  fix('retry','Exponential delay starting at 1, capped by max','Math.min(max,2**x)',[2,4],[10,30],'const max=30'),
  fix('priority','Sort labels by configured rank','x.sort((a,b)=>rank[a]-rank[b])',[['low','high'],['high','low']],[['low'],['low']],'const rank={high:0,low:1}'),
  fix('ratio','Divide by configured base with two decimal string','(x/base).toFixed(2)',[5,'0.50'],[0,'0.00'],'const base=10'),
  fix('region','Resolve null region to configured fallback, preserve empty','x??fallback',[null,'eu'],['',''],'const fallback="eu"'),
  fix('is-open','True inside half open interval','x>=start&&x<end',[9,true],[17,false],'const start=9,end=17'),
  fix('keep-zero','Default null to one, preserve zero','x??1',[null,1],[0,0,'preserves@1']),
  fix('keep-spaces','Trim only the right side','x.trimEnd()',['a ','a'],[' b',' b','preserves@1']),
  fix('keep-minus','Truncate toward zero','Math.trunc(x)',[-2.7,-2],[3,3,'preserves@1']),
  fix('keep-empty','Remove nulls but preserve empty strings','x.filter(v=>v!==null)',[[null,2],[2]],[[''],[''],'preserves@1']),
  fix('keep-order','Deduplicate preserving first occurrence','[...new Set(x)]',[[2,2],[2]],[[3,1],[3,1],'preserves@1']),
  fix('keep-leading','Pad left to four digits without truncating','x.padStart(4,"0")',['3','0003'],['12345','12345','preserves@1']),
  fix('keep-case','Replace lowercase a only with b','x.replaceAll("a","b")',['aa','bb'],['A','A','preserves@1']),
  fix('keep-json','Parse JSON string, preserve null input','x===null?null:JSON.parse(x)',['[1]',[1]],[null,null,'preserves@1']),
  fix('keep-tag','Append new tag if absent to [tags,tag]','x[0].includes(x[1])?x[0]:[...x[0],x[1]]',[[[],1],[1]],[[[1],1],[1],'preserves@1']),
  fix('keep-path','Remove one trailing slash except root','x.length>1&&x.endsWith("/")?x.slice(0,-1):x',['a/','a'],['/','/','preserves@1']),
  fix('floor-stock','Apply deltas starting zero, clamp after each','x.reduce((a,b)=>Math.max(0,a+b),0)',[[-1,2],2],[[],0]),
  fix('toggle','Count true events modulo two, return boolean','x.reduce((a,b)=>b?!a:a,false)',[[true],true],[[true,false,true],false]),
  fix('last-write','Apply [key,value] writes last wins','Object.fromEntries(x)',[[['a',1],['a',2]],{a:2}],[[],{}]),
  fix('queue','Null dequeues, other events enqueue. Return pending queue','x.reduce((a,b)=>b===null?a.slice(1):[...a,b],[])',[[1,2,null],[2]],[[null,0],[0]]),
  fix('reset-count','Sum numbers since last null','x.reduce((a,b)=>b===null?0:a+b,0)',[[1,null,3],3],[[1,null],0]),
  fix('peak-load','Peak cumulative sum including initial zero','Math.max(0,...x.map((_,i)=>x.slice(0,i+1).reduce((a,b)=>a+b,0)))',[[3,-2],3],[[-1],0]),
  fix('streak','Count trailing true flags','x.length-1-x.lastIndexOf(false)',[[false,true],1],[[true,true],2]),
  fix('stack','Zero pops last pushed nonzero. Return stack','x.reduce((a,b)=>b===0?a.slice(0,-1):[...a,b],[])',[[1,2,0],[1]],[[0],[]]),
  fix('balance','Start at 1 and apply [operator,value] events with + or *','x.reduce((a,[op,n])=>op==="+"?a+n:a*n,1)',[[['+',2],['*',3]],9],[[],1]),
  fix('changes','Count adjacent changes','x.filter((v,i)=>i>0&&v!==x[i-1]).length',[[1,2,2,1],2],[[],0]),
  fix('sum-count','Return sum and item count','[x.reduce((a,b)=>a+b,0),x.length]',[[3,2],[5,2]],[[],[0,0]]),
  fix('unicode-size','Return original and Unicode code point count','[x,[...x].length]',['abc',['abc',3]],['😀',['😀',1]]),
  fix('sorted-unique','Return unique numbers sorted ascending','[...new Set(x)].sort((a,b)=>a-b)',[[2,1,2],[1,2]],[[11,2],[2,11]]),
  fix('bounds','Return min and max or null for empty','x.length?[Math.min(...x),Math.max(...x)]:null',[[3,1],[1,3]],[[],null]),
  fix('split-label','Split at first colon, empty value if missing','[x.split(":")[0],x.split(":").slice(1).join(":")]', ['a:b:c',['a','b:c']],['x',['x','']]),
  fix('seconds-pair','Return whole minutes and leftover seconds','[Math.floor(x/60),x%60]',[65,[1,5]],[60,[1,0]])
]
export const expanded={discovery,screen,holdout:[...holdout,...harnessTasks,...additions]}
