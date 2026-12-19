import {flashRoute,verifyFlash} from '../src/flash-model'
import { randomUUID } from 'node:crypto'
import { nativeEndpoint } from '../src/experiment-plan'
import type { Spending } from '../src/spending'

// A single child receives a short-lived capability, never the provider credential.
export function harnessRelay(model: string, key: string, spending: Spending, send = fetch) {
  if (!flashRoute(model)) throw Error('DeepSeek V4.1 Flash 1214 only')
  const token = randomUUID()
  let next = 1
  let blocked = false
  const server = Bun.serve({hostname:'127.0.0.1',port:0,maxRequestBodySize:70000,
    async fetch(req, server) {
      if (req.method !== 'POST' || req.headers.get('host') !== '127.0.0.1:' + server.port ||
          req.headers.get('authorization') !== 'Bearer ' + token || blocked || next > 8) return new Response(null,{status:403})
      blocked = true
      try {
        const {turn,messages} = await req.json()
        if (turn !== next || !Array.isArray(messages)) return new Response(null,{status:400})
        const body = JSON.stringify({model,messages,max_tokens:1024,thinking:{type:'disabled'},response_format:{type:'json_object'}})
        const input = Buffer.byteLength(body) + 256
        if (input > 65536) return new Response(null,{status:413})
        await verifyFlash(model,key,send,AbortSignal.timeout(10000))
        const settle = spending.reserve(input,1024,'harness')
        const response = await send(nativeEndpoint,{method:'POST',redirect:'error',body,
          headers:{'Content-Type':'application/json',Authorization:'Bearer ' + key},signal:AbortSignal.timeout(30000)})
        if (!response.ok) return new Response(null,{status:502})
        const data = await response.json()
        settle(data.usage ? {inputTokens:data.usage.prompt_tokens,outputTokens:data.usage.completion_tokens} : null)
        if (!flashRoute(data.model)) return new Response(null,{status:502})
        next++
        blocked = false
        return Response.json(data)
      } catch { return new Response(null,{status:503}) }
    }
  })
  return {url:server.url.href,token,close:() => server.stop(true)}
}
