# Development and Benchmark Guide

This guide covers building `dsh-breeder` from source, running tests, and using offline or live benchmark scripts. Everyday plugin users do not need to clone the repository or run these commands. See [README.md](../README.md) for normal installation.

## Requirements

- [Bun](https://bun.sh) (CI uses Bun `1.4.5`)
- Node.js (CI uses Node `26` for release verification)
- Compatible DeepSeek Harness desktop build (optional for offline unit tests; used by `probe` and `project-probe`)

## Build from source and install locally

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

`pack:plugin` runs `bun run build` (bundling `src/index.ts`, `src/project-plugin.ts`, and the client script into `dist/`) and creates `.cache/dsh-breeder-<version>.tgz`. Install that tarball as a local plugin in DeepSeek Harness, restart, and open a project session.

Run the test suite and release checks with:

```sh
bun test
bun run check:release
```

`check:release` verifies that `VERSION` matches `package.json`, validates `src/default-catalog.json`, packs the plugin, checks archive contents, runs `bun install --ignore-scripts --frozen-lockfile` in a temp directory, loads `dist/project-plugin.js` and `scripts/isolate.cjs`, and executes `scripts/project-probe.ts` if Desktop Harness is installed.

## Standalone manager UI

```sh
bun run ui
```

You can also launch the standalone manager with `Breeder.cmd` (Windows) or `Breeder.sh` (macOS/Linux). Inside Harness, the manager server is spawned on demand via Bun (`src/manager-host.ts`).

## CLI scripts and execution requirements

Scripts do **not** share a single approval flag pattern. Check the exact requirement for each script below.

### Offline-only scripts

| Command | Script | Notes |
| --- | --- | --- |
| `bun run build` | `scripts/build-client.ts` | Bundles plugin entry points and client script into `dist/`. |
| `bun run doctor` | `scripts/harness.ts --doctor` | Rejects `--model` and `--approve-paid`. Verifies QuickJS WASM isolation and runs one offline replay task. |
| `bun run benchmark` | `scripts/benchmark.ts` | Fixed offline replay (`scripts/replay.json` or `--replay <file>`). Zero paid calls. |
| `bun run breed` | `scripts/benchmark.ts --breed` | Fixed offline replay over breeding suite (`scripts/breed.json`). Zero paid calls. |
| `bun run report <records.json>` | `scripts/report.ts` | Renders Markdown reports from saved offline or evolution records. |
| `bun run project` | `scripts/project.ts` | Manages local project state (`migrate`, `failure`, `status`, `compare`, `apply`, `rollback`); requires `--approve <code>` for state-changing actions. |
| `bun run check:release` | `scripts/release-check.ts` | Validates version, catalog, archive contents, and offline load. |

### Scripts supporting offline replay and optional live API execution

All scripts below default to offline replay when live flags are omitted. Live runs require explicit approval and reject unverified models outside DeepSeek V4.1 Flash 1214.

| Command / script | Offline default | Live API requirements | Source-transfer approval |
| --- | --- | --- | --- |
| `bun run harness` (`scripts/harness.ts`) | Yes | `--model <id>`, `--approve-paid`, `DEEPSEEK_API_KEY` | `--approve-sources` when `--project` is specified |
| `bun run evolve` (`scripts/evolve.ts`) | Yes (when `--model` is omitted) | `--model <id>`, `--approve-paid`, `--plan-id <signature>`, `DEEPSEEK_API_KEY` (first run prints the signature) | `--approve-sources` when project `partitions` exist |
| `bun run evolve:tools` (`scripts/evolve-tools.ts`) | Yes | `--approve-paid`, `--max-cost <USD>`, `DEEPSEEK_API_KEY` | Not used |
| `bun run evolve:design` (`scripts/evolve-tools.ts --design`) | Yes | `--approve-paid`, `--max-cost <USD>`, `DEEPSEEK_API_KEY` | Not used |
| `bun run evolve:adaptive` (`scripts/evolve-tools.ts --adaptive`) | Yes | `--approve-paid`, `--max-cost <USD>`, `DEEPSEEK_API_KEY` | Not used |
| `bun run benchmark:repository` (`scripts/evolve-tools.ts --repository`) | Yes | `--approve-paid`, `--max-cost <USD>`, `DEEPSEEK_API_KEY` | `--approve-sources <suite-hash>` |
| `bun run benchmark:policies` (`scripts/policy-study.ts`) | Yes | `--approve-paid`, `--max-cost <USD>`, `DEEPSEEK_API_KEY` | `--approve-sources <suite-hash>` |
| `scripts/workflow.ts race <cwd> <config.json>` (`scripts/competition.ts`) | Yes (when no `config` is supplied) | Two-step plan + signature approval via `workflow()`; account mode uses request/token caps, API mode uses `cost`, prices, and request caps | `--approve-sources` for non-expanded custom datasets |

## Instruction evolution and release pipeline

1. **Candidate definitions (`src/strategy.ts`, `src/tool-evolution.ts`, `src/design-study.ts`)**: Define structured strategy fields, conditional rules, tool-use genes (`batch`, `reuse`, `focus`), standalone release documents (`planning3`–`planning10`), and design-comparison policies (`direct`, `single`, `pair`, `adaptive`).
2. **Comparison and screening (`scripts/policy-study.ts`, `scripts/policy-comparison.ts`, `scripts/evolve-tools.ts`)**: Evaluate candidates against the baseline or current bundled instruction. Paired policy studies use `paired-majority-v1` (2 runs, adding a 3rd run when outcomes disagree) or `fixed-three-v1` (always 3 runs).
3. **Review gate (`scripts/review-default.ts`)**: Checks that discovery and validation sets do not overlap, verifies repeated attempt summaries, blocks any regression where the baseline passed and the candidate failed, and requires `--approve <report hash>`.
4. **Catalog selection (`scripts/select-defaults.ts`)**: Verifies matching release version, `deepseek-v4.1-flash-1214` evidence, comparable holdout sets, and selects winners for `quality`, `balanced`, and `economy`.
5. **Release bundling (`src/default-catalog.json`)**: Only aggregate evidence and verified fingerprints enter the published package. Runtime code (`releaseCatalog` in `src/default-policy.ts`) rejects unverified or incompatible entries.

## Bundled catalog provenance

The bundled `general` instruction (`doc:baseline:~planning3`) in `src/default-catalog.json` matches the validation artifacts under `benchmarks/3.25.0/`:

- `benchmarks/3.25.0/planning3.json` — paired validation records (18 independent tasks, `baseline` vs. `doc:baseline:~planning3`)
- `benchmarks/3.25.0/planning4.json` — companion candidate records for the same holdout set
- `benchmarks/3.25.0/summary.json` — screen and final aggregate scores across candidates (`s-00030` / `doc:baseline:~planning3`, `s-00040` / `doc:baseline:~planning4`, `s-00050`, `baseline`, `contract`)

Only `doc:baseline:~planning3` is shipped in `src/default-catalog.json`. Other strategies in `src/strategy.ts` and scripts in `scripts/` are research and evaluation tooling, not active bundled defaults.

## Where data is stored

- Project approvals and preferences: `~/.dsh-breeder/v1/projects/` (or `demo/` for offline practice)
- Workflow v3 runs and deployment state: `~/.dsh-breeder/v3/<project-key>/`
- Archived workflow v2 state: `~/.dsh-breeder/v2/<project-key>/`
- Temporary pack and study outputs: `.cache/` (git-ignored)
- Chat review comparison statistics: in memory only (not written to disk)
