import {resolve} from 'node:path'
import {projectKey} from '../src/project-state'
import {workflow} from './workflow-service'

const [action='demo',path='.',arg,signature,consent]=process.argv.slice(2)
const key=projectKey(resolve(action==='sandbox'?'.':path),process.env.BREEDER_TASK_TYPE||undefined)
const input=['sandbox','harbor'].includes(action)?await Bun.file(path).json():
  action==='race' && arg?{config:await Bun.file(arg).json()}:
  ['run','compare','verify'].includes(action)?{task:await Bun.file(arg).json()}:{id:arg}
console.log(await workflow(key,action,input,action==='migrate'?arg:signature,consent==='--approve-sources'))
