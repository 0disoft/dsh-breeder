import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

export function browserCommand(platform: string, address: string) {
  if (platform === 'win32') return ['rundll32.exe', 'url.dll,FileProtocolHandler', address]
  if (platform === 'darwin') return ['open', address]
  return ['xdg-open', address]
}

export function desktopPaths(platform: string, home: string, local?: string) {
  if (platform === 'win32') return local ? [join(local, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')] : []
  if (platform === 'darwin') return ['/Applications', join(home, 'Applications')].map(dir =>
    join(dir, 'DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness'))
  return ['/opt/DeepSeek Harness/deepseek-harness', '/opt/deepseek-harness/deepseek-harness', '/usr/bin/deepseek-harness']
}
const override = process.env.BREEDER_HARNESS_EXE
const paths = override ? [override] : desktopPaths(process.platform, homedir(), process.env.LOCALAPPDATA)
export const executable = paths.find(file => isAbsolute(file) && statSync(file, { throwIfNoEntry: false })?.isFile())
export function requireDesktop() {
  if (!executable) throw Error('DeepSeek Harness 실행 파일의 절대 경로를 BREEDER_HARNESS_EXE에 지정하세요.')
  return executable
}
export const hostScript = join(import.meta.dir, 'host.cjs')
