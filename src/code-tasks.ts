import type { Check as Case } from './graders'
function transform(id: string, prompt: string, expression: string, example: Case, checks: Case[]) {
  const files = (expr: string): Record<string,string> => ({ 'solution.ts': 'function solve(x:any):any { return ' + expr + ' }' })
  return { id, prompt, example, checks, files: files('x'), answer: files(expression) }
}
function task(id: string, prompt: string, broken: string, fixed: string, example: Case, checks: Case[], multi = false) {
  const solve = (expr: string) => 'function solve(x: number): number { return ' + expr + ' }'
  function files(expr: string): Record<string, string> {
    return multi ? { 'config.ts': 'const unit = ' + (expr === fixed ? '10' : '9'), 'solution.ts': solve(expr) }
      : { 'solution.ts': solve(expr) }
  }
  return { id, prompt, example, checks, files: files(broken), answer: files(fixed) }
}
export const codeTasks = [
  task('pages', '12 items per page. Count required pages.', 'Math.floor(x/12)', 'Math.ceil(x/12)', [13,2], [[0,0],[12,1],[25,3]]),
  task('distance', 'Distance from 5', 'x-5', 'Math.abs(x-5)', [2,3], [[5,0],[9,4],[-2,7]]),
  task('percent', 'Clamp to 0..100', 'Math.min(100,x)', 'Math.max(0,Math.min(100,x))', [-1,0], [[-4,0],[54,54],[101,100]]),
  task('odd', '1 if odd, otherwise 0', 'x%2', 'Math.abs(x%2)', [-3,1], [[-7,1],[4,0],[3,1]]),
  task('seconds', 'Whole minutes elapsed', 'Math.round(x/60)', 'Math.floor(x/60)', [59,0], [[0,0],[61,1],[119,1]]),
  task('hours', 'Wrap integer hour into 0..23', 'x%24', '(x%24+24)%24', [-1,23], [[-25,23],[24,0],[49,1]]),
  task('sign', 'Return sign as -1,0,1', 'x<0?-1:1', 'Math.sign(x)', [0,0], [[0,0],[-3,-1],[8,1]]),
  task('even', 'Next even integer at or above x', 'Math.floor(x/2)*2','Math.ceil(x/2)*2',[3,4],[[2,2],[-3,-2],[9,10]]),
  task('packs', 'Set unit to 10. Count packs needed, rounding up.', 'Math.floor(x/unit)', 'Math.ceil(x/unit)', [11,2], [[10,1],[20,2],[21,3]],true),
  task('shipment', 'Set unit to 10. Price x units plus 5.', 'x*unit', 'x*unit+5', [2,25], [[0,5],[1,15],[10,105]],true),
  task('remainder', 'Set unit to 10. Units left after packing full boxes.', 'x/unit', 'x%unit', [14,4], [[20,0],[29,9],[101,1]],true),
  task('blocks', 'Set unit to 10. Count complete blocks.', 'x/unit', 'Math.floor(x/unit)', [19,1], [[10,1],[29,2],[1,0]],true),
  task('limit', 'Keep negatives at zero and cap maximum at 9', 'Math.max(0,x)', 'Math.min(9,Math.max(0,x))', [11,9], [[-3,0],[8,8],[21,9]]),
  task('round', 'Round to nearest multiple of 5, ties up', 'Math.floor(x/5)*5', 'Math.round(x/5)*5', [4,5], [[10,10],[12,10],[12.5,15]]),
  task('price', 'Keep first 2 hours free then charge 3 per started hour', 'Math.max(0,x-2)*3','Math.max(0,Math.ceil(x-2))*3',[2.1,3],[[1,0],[4,6],[4.2,9]]),
  task('tier', 'Double only the portion exceeding 100', 'x>100?2*x:x', 'x+Math.max(0,x-100)', [110,120], [[30,30],[100,100],[120,140]]),
  task('square', 'Implement square', '0', 'x*x', [2,4], [[-3,9],[0,0],[9,81]]),
  task('temperature', 'Convert Celsius to Fahrenheit', '0', 'x*9/5+32', [0,32], [[100,212],[-40,-40],[10,50]]),
  task('triangle', 'Sum integers 1 through x', '0', 'x*(x+1)/2', [3,6], [[0,0],[1,1],[10,55]]),
  task('shipping', 'Shipping is 5 below 50, otherwise free', '0', 'x<50?5:0', [40,5], [[0,5],[49,5],[50,0]]),
]

export const transforms = [
  transform('trim', 'Remove surrounding whitespace.', 'x.trim()', [' a ', 'a'], [[' a b ', 'a b']]),
  transform('unwrap', 'Return the value property of the JSON object.', 'x.value', [{value: 2}, 2], [[{value: false}, false]]),
  transform('nonblank', 'Return true only for nonblank strings.', 'typeof x === "string" && !!x.trim()', [' ', false], [['ok', true], [0, false]]),
]

// Virtual projects share a fixed, public example. Additional checks never enter the prompt.
function project(id: string, prompt: string, config: string, broken: string, fixed: string, example: Case, checks: Case[]) {
  const files = (body: string): Record<string,string> => ({ 'config.ts':config, 'solution.ts':'function solve(x:any) { ' + body + ' }' })
  return { id, prompt: prompt + ' Only edit solution.ts.', example, checks: [...checks,[null,['solution.ts'],'fileScope@1'] as Case], files:files(broken), answer:files(fixed) }
}
export const projects = [
  project('bugfix-count','Reject negative counts with an exception. Zero costs nothing. Multiply other counts by unit (5).',
    'const unit = 5', 'return (x || 1)*unit', 'if(x<0) throw new RangeError(); return x*unit', [0,0], [[-1,true,'throws@1'],[2,10,'preserves@1']]),
  project('feature-discount','Apply a 10% discount to orders of 100 or more. Keep smaller totals unchanged.',
    'const discount = 0.1','return x','return x>=100 ? x*(1-discount) : x',[100,90],[[99,99,'preserves@1'],[110,[99,0.001],'approximate@1']]),
  project('refactor-label','Use the shared label helper and preserve the ID- prefix, including for zero.',
    'const label = (x:number) => "ID-"+x','return x ? "ID-"+x : ""','return label(x)',[0,'ID-0'],[[7,'ID-7','preserves@1']]),
  project('docs-usage','Generate a usage line containing the command tool and --help, never the word deprecated.',
    'const command = "tool"','return command','return command+" --help"',[0,'tool --help'],[[1,'--help','contains@1'],[1,'deprecated','notContains@1']]),
  project('data-profile','Return {name: trimmed input, active: true}.',
    'const active = true','return x','return {name:x.trim(),active}', [' Ana ',{name:'Ana',active:true}], [['Test',{name:'string',active:'boolean'},'jsonSchema@1']]),
  project('config-limit','Clamp a numeric setting to the configured bounds (1..8).',
    'const min = 1, max = 8','return x','return Math.max(min,Math.min(max,x))',[9,8],[[0,1],[5,5],[10,[1,8],'range@1'],[null,6,'maxToolCalls@1']]),
]

export const harnessTasks = [...codeTasks, ...transforms, ...projects]
