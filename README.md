# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

`dsh-breeder` is an experimental DeepSeek Harness plugin for comparing task instructions and review strategies against the same request before adopting them in a project.

## Features

- **Chat text review and comparison**: Run draft-only, conditional, or full draft-review-revise flows in a project session, compare them on a shared draft, and track user-rated outcomes.
- **Bundled default instruction**: Supplies a verified system-prompt instruction for `deepseek-v4.1-flash-1214` (`general` scope) with preference controls in **Settings → Breeder**.
- **Workflow management UI**: Inspect sessions, runs, approvals, and project settings from Harness or the standalone local manager (`bun run ui`).
- **Offline benchmarks and evolution scripts**: Replay fixed fixtures and QuickJS-isolated tasks locally; paid model runs stay disabled unless explicitly approved via CLI flags.

## Installation

Requires [Bun](https://bun.sh) and a compatible DeepSeek Harness desktop build.

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

Install the generated `.cache/dsh-breeder-<version>.tgz` as a local plugin in DeepSeek Harness, restart the app, and open a project session.

## Usage

### Harness commands

Run `/breeder` inside an open project session. `/breeder doctor` and `/breeder lang <code>` work without an active project directory.

| Command | Behavior |
| --- | --- |
| `/breeder` | Points to **Settings → Breeder** to open workflow management. |
| `/breeder demo` | Replays bundled offline workflow data (not a live benchmark). |
| `/breeder race` | Runs workflow comparison for the active project directory. |
| `/breeder status` | Shows stored workflow state for the active project directory. |
| `/breeder migrate` | Runs workflow migration for the active project directory. |
| `/breeder run <arg>` | Queues a run request for the manager in **Settings → Breeder**. |
| `/breeder compare <arg>` | Queues a comparison request for the manager in **Settings → Breeder**. |
| `/breeder verify <arg>` | Queues a verification request for the manager in **Settings → Breeder**. |
| `/breeder review ...` | Runs chat text review and comparison commands (listed below). |
| `/breeder doctor` | Reports session and Settings client connection status. |
| `/breeder lang <code>` | Sets output language for the session (`en`, `ko`, `zh-Hans`, `hi`, `es`, `fr`). |
| `/breeder stop` | Requests shutdown of the active manager server for the session. |

### Text review commands

Review commands run only after confirmation within 2 minutes in the same session and project.

| Command | Behavior | Model calls |
| --- | --- | --- |
| `/breeder review <request>` | Generates a draft, runs an independent review, and revises once if flagged. | 2–3 |
| `/breeder review --single <request>` | Generates a draft without review. | 1 |
| `/breeder review --auto <request>` | Applies local rules: single-line transformation prompts up to 300 characters skip review; prompts with numbers, code, constraints, or uncertainty run review. | 1–3 |
| `/breeder review --compare <request>` | Runs full review and compares it against the conditional path on the same draft. | 2–3 |
| `/breeder review confirm <code>` | Confirms and executes the pending review request. | As shown in preview |
| `/breeder review cancel` | Cancels the pending or running review request. | 0 |
| `/breeder review --rate <code> <rating>` | Rates a comparison as `both`, `full`, `auto`, or `neither` (identical answers accept only `both` or `neither`). | 0 |
| `/breeder review --draft <code> <pass\|fail>` | Rates the pre-revision draft when full review revised the answer and `--auto` also ran review. | 0 |
| `/breeder review --stats` | Prints completed comparison stats, user ratings, and recent interrupted runs for the current session and project. | 0 |
| `/breeder review --clear` | Clears stored comparison and interruption stats for the current session and project. | 0 |

### Settings panel

Open **Settings → Breeder** to inspect:

- The last applied system instruction for the current session (kept in memory for up to 100 sessions).
- Bundled default instructions and per-session task/goal preferences (changes apply on the next conversation turn).
- Review comparison records for the current session and project, 10 rows at a time, with rating controls.

Viewing or rating comparisons in Settings does not call a model and does not transmit answer text to the Settings screen.

### Standalone UI and CLI

Run `bun run ui` (or `Breeder.cmd` / `Breeder.sh`) to start the standalone local manager.

| Command | Purpose |
| --- | --- |
| `bun run build` | Builds the plugin bundles and client script into `dist/`. |
| `bun run doctor` | Checks QuickJS WASM isolation and runs a single offline replay task. |
| `bun run benchmark` | Runs the offline fixture benchmark (`scripts/benchmark.ts`). |
| `bun run benchmark:policies` | Compares prompt and tool-batching policies against repository bugfix tasks. |
| `bun run benchmark:repository` | Benchmarks design comparison policies on pinned Git regression tasks. |
| `bun run evolve:tools` | Evaluates tool-use policy variations. |
| `bun run evolve:design` | Compares single vs. A/B design planning before implementation. |
| `bun run evolve:adaptive` | Routes design comparison by task complexity with isolated probes. |
| `bun run check:release` | Verifies `VERSION`, bundled catalog integrity, archive contents, and offline load. |

The benchmark and evolution scripts replay offline by default. Live API execution requires `DEEPSEEK_API_KEY`, `--approve-paid`, and `--max-cost <USD>`. `benchmark:policies` and `benchmark:repository` also require `--approve-sources <suite-hash>` before sending repository excerpts.

## Bundled default

`src/default-catalog.json` includes one verified `general` instruction (`doc:baseline:~planning3`) for `deepseek-v4.1-flash-1214`:

> Preserve existing behavior; make the smallest change and emit minimal output.

| Metric (18 paired tasks) | Baseline | Candidate |
| --- | --- | --- |
| Passed | 18 / 18 | 18 / 18 |
| Total tokens | 9,245 | 7,424 |
| Elapsed time | 28,451 ms | 25,476 ms |

## Privacy and limits

- **Model requirement**: Chat review accepts only `deepseek-account` models verified as DeepSeek V4.1 Flash 1214 (the pinned `deepseek-v4.1-flash-1214` ID or the `deepseek-flash` alias with `DeepSeek-V4.1-Flash` / `1214` metadata), preferring the pinned ID.
- **Request scope**: Review prompts are limited to 4,000 characters. Review does not read prior conversation or project files, modify files, or run tests. The prompt and draft are sent to the model; review comments are also sent when revising. Revisions are not reviewed again.
- **In-memory storage**: Request text and answers are not saved in statistics. Completed comparisons and interrupted runs are kept in memory only for up to 100 session/project pairs (latest 100 entries each) and are cleared on exit.
- **Metrics and billing**: Interrupted or failed calls are excluded from token and latency averages, though calls already started may consume account quota. Success rates use only directly rated entries. When both paths produce the same answer, the result is reused.
- **No automatic approval**: Keyword routing is heuristic and may misclassify task difficulty. The plugin does not automatically grade answer quality or approve deployment policies.
