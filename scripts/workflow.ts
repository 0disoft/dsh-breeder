import {resolve} from 'node:path'
import {projectKey} from '../src/project-state'
import {workflow} from './workflow-service'

const [action='demo',path='.',arg,signature,consent]=process.argv.slice(2)
const auto=process.env.BREEDER_AUTO_ROUTE==='1' && ['run','compare'].includes(action)
const key=projectKey(resolve(action==='sandbox'?'.':path),auto?undefined:process.env.BREEDER_TASK_TYPE||undefined)
const race=action==='race' && arg?await Bun.file(arg).json():undefined
const input=['sandbox','harbor'].includes(action)?await Bun.file(path).json():
  action==='diff'?{base:arg,id:signature}:
  race?(race.suite?{suite:race.suite,config:race.config,simulate:race.simulate,resume:process.env.BREEDER_RESUME_ID||undefined,selection:race.selection}:{config:race,selection:race.selection,resume:process.env.BREEDER_RESUME_ID||undefined}):
  ['run','compare','verify'].includes(action)?{auto,task:await Bun.file(arg).json()}:{id:arg}
console.log(await workflow(key,action,input,action==='diff'?undefined:action==='migrate'?arg:signature,consent==='--approve-sources'))
