import { configure } from '../src/live'
import { preferences, savePreferences } from '../src/management'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { requireDesktop, hostScript } from './desktop'
import { active, commitState, digest, projectKey, readState } from '../src/project-state'
import { rollback, rollbackPlan } from '../src/project'
import { strategies } from '../src/index'

// Only this child process sees the temporary home. No real user approvals are read or changed.
const home = mkdtempSync(join(tmpdir(), 'breeder-project-'))
const root = join(home, '.dsh-breeder', 'v1', 'projects')
const project = join(home, 'project')
const other = join(home, 'other')
function check(cwd: string, strategy: keyof typeof strategies, task = 'project probe') {
  const probe = spawnSync(requireDesktop(), ['--expose-internals', hostScript, '--replay', '--project-probe'], {
    input: JSON.stringify({ task, answer: '{}', strategy, cwd }),
    env: { ...process.env, USERPROFILE: home, HOME: home, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 20000, encoding: 'utf8',
  })
  if (probe.error) throw probe.error
  if (probe.status !== 0 || !JSON.parse(probe.stdout).host) throw Error(probe.stderr || 'No host result')
  console.log('OK', cwd === project ? 'project' : 'other', strategy)
}
try {
  mkdirSync(project)
  mkdirSync(other)
  const key = projectKey(project)
  const state = commitState(root, readState(root, key), [{
    id: 'full', hash: digest(strategies.full), evidence: 'fixture', approvedAt: new Date().toISOString(),
  }])
  savePreferences(root, key, { mode: 'observe', auto: true, retention: 30, outcomes: [] })
  check(project, active(state))
  const [turn] = preferences(root, key).outcomes
  if (turn?.strategy !== 'full' || turn.status !== 'unknown' || turn.model !== 'offline@fixture' || turn.tokens !== 13) {
    throw Error('Unexpected offline observation: ' + JSON.stringify(turn))
  }
  check(other, 'doc:baseline:~planning3')
  rollback(root, key, false, rollbackPlan(state, false).approval)
  check(project, 'baseline')
  const id = 'doc:full:rounding.adjacent:regression.preserve'
  const instruction = strategies[id]
  const generated = commitState(root, readState(root, key), [{
    id, instruction, hash: digest(instruction), evidence: 'fixture', approvedAt: new Date().toISOString(),
  }])
  check(project, active(generated))
  const scoped = projectKey(project, 'bugfix')
  commitState(root, readState(root, scoped), state.stack)
  savePreferences(root, key, { ...preferences(root, key), routing: true })
  savePreferences(root, scoped, { mode: 'observe', auto: true, retention: 30, outcomes: [] })
  check(project, 'full', '로그인 버그 고쳐줘')
  check(project, active(generated), '버그 원인만 분석해 줘')
  if (preferences(root, scoped).outcomes[0]?.strategy !== 'full') throw Error('Missing scoped observation')
  const latest = commitState(root, generated, [...generated.stack, ...state.stack])
  const pref = preferences(root,key)
  configure(pref,latest,'offline@fixture','start',undefined,10)
  const test = pref.comparisons![0]
  for (const strategy of [test.control,test.candidate]) {
    for (let i = 0; i < 30; i++) {
      const passed = strategy === test.candidate || i < 7
      pref.outcomes.push({ group:strategy + i, comparison:test.id, deployment:test.deployment, model:'offline@fixture', strategy,
        source:'confirmed', status: passed ? 'success' : 'failure', passed, at:Date.now(),revision:latest.revision })
    }
  }
  configure(pref,latest,'offline@fixture','route',test.id)
  savePreferences(root,key,pref)
  check(project,active(generated))
  const after = preferences(root,key)
  if (after.outcomes.at(-1)?.routed !== test.id) throw Error('Model route not recorded')
  configure(after,latest,'offline@fixture','stop',test.id)
  savePreferences(root,key,after)
  check(project,active(latest))
} finally {
  rmSync(home, { recursive: true, force: true })
}
