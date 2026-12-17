import {execFileSync} from 'node:child_process'
import type {Result} from '../src/graders'
export function batchGrade(batch:{files:Record<string,string>,inputs:unknown[]}[]){
  const script=`const {check}=require('./scripts/isolate.cjs');
  (async()=>{const results=[];for(const t of JSON.parse(require('fs').readFileSync(0,'utf8')))
  results.push(await check(t.files,t.inputs,true)); console.log(JSON.stringify(results))})()`
  const results:Result[][]=JSON.parse(execFileSync('node',['-e',script],{input:JSON.stringify(batch),encoding:'utf8'}))
  if(results.length!==batch.length) throw Error('Incomplete batch')
  return results
}
