import { baseOf } from '../src/strategy'
import { spawnSync } from 'node:child_process'
import { TrialFailure, type Driver } from '../src/benchmark'
import { executable, hostScript } from './desktop'

export function replayDriver(replay: Record<string, Record<string, string>>): Driver {
  return ({ id, strategy, task, timeoutMs }) => {
    const answer = JSON.stringify({ 'solution.ts': replay[id][baseOf(strategy)] })
    if (!executable) {
      if (process.env.BREEDER_HARNESS_EXE) throw new TrialFailure('host')
      return { host: 'portable-fixture', patch: JSON.parse(answer), usage: null, toolCalls: 0 }
    }
    const result = spawnSync(executable, ['--expose-internals', hostScript, '--replay'], {
      input: JSON.stringify({ task, strategy, answer }),
      timeout: timeoutMs,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
    })
    if (result.error && 'code' in result.error && result.error.code === 'ETIMEDOUT') return 'timeout'
    if (result.error || result.status !== 0) throw new TrialFailure('host')
    return JSON.parse(result.stdout)
  }
}
