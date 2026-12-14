import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const home = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness')
const exe = join(home, 'DeepSeek Harness.exe')
if (process.platform !== 'win32' || !process.env.LOCALAPPDATA || !existsSync(exe)) {
  console.error('DeepSeek Harness Windows desktop installation not found')
  process.exit(1)
}
const result = spawnSync(exe, ['--expose-internals', join(import.meta.dir, 'host.cjs')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  timeout: 20000,
  encoding: 'utf8',
})
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
if (result.error) throw result.error
if (result.status !== 0 || !result.stdout.includes('BREEDER_PROBE_OK')) process.exit(1)
