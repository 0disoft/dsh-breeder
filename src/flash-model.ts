import { ModelChange } from './model-version'

export const flashAlias = 'deepseek-flash'
export type CatalogModel = { id:string; name?:string; badge?:{text?:string}; client_metadata?:{'deepseek-harness'?:{badge?:{text?:string}}} }

export function pinnedFlash(id: string) {
  return typeof id === 'string' && /^deepseek[-_]v?4[._-]1[-_]flash[-_]1214$/i.test(id)
}

export function flashRoute(id: string) {
  return id === flashAlias || pinnedFlash(id)
}

export function verifiedFlash(row: CatalogModel) {
  if (pinnedFlash(row.id)) return true
  const badge = row.badge ?? row.client_metadata?.['deepseek-harness']?.badge
  return row.id === flashAlias && (pinnedFlash(row.name ?? '') ||
    (row.name === 'DeepSeek-V4.1-Flash' && badge?.text === '1214'))
}

export async function verifyFlash(id:string, key:string, send:typeof fetch, signal:AbortSignal) {
  if (pinnedFlash(id)) return
  if (id !== flashAlias) throw new ModelChange('DeepSeek V4.1 Flash 1214 only')
  const response = await send('https://api.deepseek.com/models', {
    headers:{Authorization:'Bearer ' + key}, redirect:'error', signal
  })
  const rows = response.ok ? (await response.json()).data : undefined
  if (!Array.isArray(rows) || !verifiedFlash(rows.find(row => row.id === id) ?? {id:''})) {
    throw new ModelChange('DeepSeek V4.1 Flash 1214 모델 확인 실패')
  }
}
