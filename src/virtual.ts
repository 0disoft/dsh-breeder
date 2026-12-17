import { isDeepStrictEqual } from 'node:util'
import { harnessTasks } from './code-tasks'
import { sortableInput, validateGrader, type Check } from './graders'

export type Virtual = {
  schema: 4; task: string; family: string; split: 'discovery' | 'screen' | 'holdout'
  publicProbes?:Check[]
  prompt: string; files: Record<string,string>; answer: Record<string,string>; example: Check; checks: Check[]
}

export function virtualTask(row:Virtual, live=false) {
  const invalid = () => { throw Error('Invalid virtual project: ' + row.task) }
  if (row.schema!==4 || Object.keys(row).filter(k=>k!=='publicProbes').sort().join() !== 'answer,checks,example,family,files,prompt,schema,split,task' ||
      ![row.task,row.family].every(id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(id)) ||
      harnessTasks.some(t => t.id === row.task) || !['discovery','screen','holdout'].includes(row.split) ||
      typeof row.prompt !== 'string' || !row.prompt.trim() || row.prompt.length > 1000 || JSON.stringify(row).length > 12000) invalid()
  const {files,answer,example,checks} = row
  const names = Object.keys(files)
  if (!names.length || names.length > 4 || names.length !== Object.keys(answer).length ||
      names.filter(name => files[name] !== answer[name]).length !== (live?0:1)) invalid()
  const code = names.every(name => /[.][jt]s$/.test(name))
  for (const name of names) {
    if (!/^[a-zA-Z0-9_-]{1,48}[.](js|ts|json|md|txt|ini)$/.test(name) || (!code && /[.][jt]s$/.test(name))) invalid()
    for (const value of [files[name],answer[name]]) {
      if (typeof value !== 'string' || !value || value.length > 4096) invalid()
      if (name.endsWith('.json')) JSON.parse(value)
    }
  }
  if (!Array.isArray(example) || example.length !== 2 || !Array.isArray(checks) || !checks.length || checks.length > 12) invalid()
  const {publicProbes}=row
  if(publicProbes!==undefined && (!Array.isArray(publicProbes)||!publicProbes.length||publicProbes.length>12)) invalid()
  for (const check of [example,...checks,...(publicProbes??[])]) {
    if (!Array.isArray(check) || ![2,3].includes(check.length)) invalid()
    const [input,expected,grader = 'equals@1'] = check
    const tool = grader === 'fileScope@1' || grader === 'maxToolCalls@1'
    if (!validateGrader(grader,expected,files) || (tool && input !== null) ||
        (!code && !tool && (typeof input !== 'string' || !Object.hasOwn(files,input)))) invalid()
  }
  return { id:row.task, prompt:row.prompt, files, answer, example, checks, ...(publicProbes?{publicProbes}:{}) }
}

export function checkPartitions(rows: Virtual[]) {
  const seen = new Map<string,string>()
  const normalize = (text:string) => text.toLowerCase().replace(/[0-9 ]+/g,'')
  for (const row of rows) {
    const source = Object.values(row.files).map(normalize).sort().join('|')
    for (const key of ['family:'+row.family, 'prompt:'+normalize(row.prompt), 'source:'+source]) {
      if (seen.has(key) && seen.get(key) !== row.split) throw Error('과제 그룹 또는 유사 과제가 여러 단계에 중복됩니다.')
      seen.set(key,row.split)
    }
  }
}

export function validateNewChecks(row:Virtual) {
  const exact:Check[]=[]
  for(const check of [row.example,...(row.publicProbes??[]),...row.checks]) {
    const [input,expected,grader='equals@1']=check
    if(grader==='sortedPermutation@1' && !sortableInput(input)) throw Error('Expected numeric array for sortedPermutation@1')
    if(grader!=='equals@1' && grader!=='preserves@1') continue
    if(exact.some(([prior,value])=>isDeepStrictEqual(prior,input) && !isDeepStrictEqual(value,expected))) {
      throw Error('Conflicting expectation for '+row.task)
    }
    exact.push(check)
  }
}

export function sessionTask(input:Virtual) {
  const task=Object.hasOwn(input,'answer')?virtualTask(input):virtualTask({...input,answer:input.files},true)
  validateNewChecks(input)
  return task
}
