import {checkIsolation} from './harness-runner'
import {discovery,screen,holdout} from '../src/hard-suite'
import {Spending} from '../src/spending'
import {flash,hardEngine,verify} from './hard-engine'

const action=process.argv[2]??'verify'
await checkIsolation()
if(action==='verify') await verify([...discovery,...screen,...holdout])
else {
  if(!process.argv.includes('--approve-paid') || (action!=='adaptive' && action!=='search' && action!=='evaluate'))
    throw Error('Paid mode requires approval')
  const dir=action==='adaptive'?'.cache/hard-adaptive-flash-1214':'.cache/hard-v1-flash-1214'
  const spend=new Spending({requests:2000,cost:action==='adaptive'?1.8:action==='search'?0.55:1.65,
    inputPrice:flash.inputPrice,outputPrice:flash.outputPrice})
  await hardEngine(dir,flash,spend)(action)
}
