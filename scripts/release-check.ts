import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { name, version } from '../package.json'
import { comparable, releaseCatalog } from '../src/default-policy'
import { executable } from './desktop'

function run(cwd: string, ...args: string[]) {
  const proc = Bun.spawnSync([process.execPath,...args], {cwd,stdout:'inherit',stderr:'inherit'})
  if (proc.exitCode !== 0) throw Error('Failed: ' + args.join(' '))
}
const root = join(import.meta.dir,'..')
if (readFileSync(join(root,'VERSION'),'utf8').trim() !== version) throw Error('Version mismatch')
const catalog = JSON.parse(readFileSync(join(root, 'src/default-catalog.json'), 'utf8'))
if (!Array.isArray(catalog)) throw Error('Expected a default catalog array')
const approved = releaseCatalog(catalog)
if (approved.length !== catalog.length || approved.some(item =>
    !comparable(approved.filter(p => p.model === item.model && p.task === item.task))))
  throw Error('Unverified or ambiguous built-in instructions')
console.log('Verified built-in instructions:', approved.length)
mkdirSync(join(root,'.cache'),{recursive:true})
run(root,'run','pack:plugin')
const dir = mkdtempSync(join(tmpdir(),'breeder-release-'))
try {
  const archive = new Bun.Archive(await Bun.file(join(root,'.cache',name + '-' + version + '.tgz')).arrayBuffer())
  await archive.extract(dir)
  const pkg = join(dir,'package')
  for (const file of ['src/default-catalog.json','Breeder.cmd','Breeder.sh','dist/index.js','dist/project-plugin.js','client/index.js','dist/client.js','manager/browser.js','manager/messages.json','manager/index.html','manager/app.js','manager/workflow.js','scripts/workflow-service.ts','scripts/workflow.ts','manager/overview.js','manager/comparison.js','manager/style.css','scripts/manager.ts','scripts/isolate.cjs','cordis.patch.yml']) {
    if (!existsSync(join(pkg,file))) throw Error('Missing: ' + file)
  }
  run(pkg,'install','--ignore-scripts','--frozen-lockfile')
  run(pkg,'-e',"await import('./dist/project-plugin.js'); require('./scripts/isolate.cjs')")
  if (executable) run(pkg,'scripts/project-probe.ts')
  else console.log('SKIP: Desktop Harness unavailable; verify separately before release.')
} finally { rmSync(dir,{recursive:true,force:true}) }
