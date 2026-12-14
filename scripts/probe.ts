import { spawnSync } from 'node:child_process'
import { requireDesktop, hostScript } from './desktop'

const result = spawnSync(requireDesktop(), ['--expose-internals', hostScript], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  timeout: 20000,
  encoding: 'utf8',
})
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
if (result.error) throw result.error
if (result.status !== 0 || !result.stdout.includes('BREEDER_PROBE_OK')) process.exit(1)
