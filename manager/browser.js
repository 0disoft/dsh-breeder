import { mountManager } from './app.js'
const secret = location.hash.slice(1) || sessionStorage.getItem('breeder')
if (secret) sessionStorage.setItem('breeder', secret)
history.replaceState(null, '', '/')
mountManager(document, async data => {
  const response = await fetch('/api', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-breeder': secret },
    body: JSON.stringify(data),
  })
  if (response.status === 403) throw Error('연결이 만료됐습니다. 관리 화면을 다시 실행하세요.')
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
})
