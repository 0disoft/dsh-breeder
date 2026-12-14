import { existsSync } from 'node:fs'
import { join } from 'node:path'

const home = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness')
export const executable = join(home, 'DeepSeek Harness.exe')
if (process.platform !== 'win32' || !process.env.LOCALAPPDATA || !existsSync(executable)) {
  console.error('DeepSeek Harness Windows desktop installation not found')
  process.exit(1)
}
export const hostScript = join(import.meta.dir, 'host.cjs')
