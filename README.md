<p align="center">
  <img src="icon.png" alt="Breeder" width="72" />
</p>

<h1 align="center">Breeder</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-breeder"><img src="https://img.shields.io/npm/v/dsh-breeder" alt="npm version" /></a>
</p>

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Breeder (`dsh-breeder`) brings benchmark-tested instructions to DeepSeek Harness. It automatically applies verified bundled guidance to supported conversations, so you can benefit from workflow comparisons without running experiments yourself. Only instructions that pass independent evaluation ship in the package.

## Key features

- **Automatic built-in guidance**: Adds a verified system instruction with zero extra model calls.
- **No setup or API key**: Works immediately after installation using bundled defaults.
- **User controls**: Toggle automatic application globally or per project and choose goal preferences in **Settings → Breeder**.
- **Optional text review**: Run on-demand draft, conditional, or full review comparisons with your DeepSeek account.

## Installation

Install `dsh-breeder` from npm—no repository clone or manual build is needed.

1. **DeepSeek Harness UI**: Open **Settings → Plugins** (or your Plugin Market), add the npm package `dsh-breeder`, then click **Install** and **Enable**.
2. **Harness CLI**:
   ```sh
   dsh plugin --profile web add dsh-breeder
   ```
3. Restart DeepSeek Harness and open a project session.
4. Check **Settings → Breeder** to confirm automatic guidance is enabled.

Built-in instructions, **Settings → Breeder**, `/breeder doctor`, and `/breeder review` do not require Bun. Bun is only needed for the workflow manager UI, `/breeder demo`/`race`/`status`/`migrate`, source builds, and benchmark scripts.

## Automatic application

Automatic guidance is **on by default** for all models and providers in an open project. If no model-specific instruction matches, Breeder uses the general instruction benchmarked on DeepSeek V4.1 Flash 1214. Results on other models may differ. The following rules apply in order.

1. Active live comparison or routed experiment
2. Approved per-model policy for the project or task type
3. Approved project strategy stack
4. Preserved rollback state or `BREEDER_GOAL`
5. Automatic toggle (`Off` disables injection)
6. Matching bundled default instruction

Disable it under **Settings → Breeder** by setting **Automatically apply built-in instructions across projects** or **This project** to **Off** (effective next turn). **Restore recommended settings** re-enables shared defaults and removes the project override while keeping approvals.

## Quality, balanced, and economy

In **Settings → Breeder**, **Quality**, **Balanced**, and **Economy** rank competing instructions when multiple candidates match a task:

- **Quality**: Pass count → lowest peak task tokens → total tokens.
- **Balanced**: Pass count → total tokens.
- **Economy**: Total tokens → pass count.

Currently, only **one** `general` instruction (`doc:baseline:~planning3`) is bundled, so all three goals select that same instruction.

## Evolution and verification

Instructions are developed outside user chats:

`Candidate generation → Baseline comparison → Independent holdout → Repeated runs & regression checks → Winner selection → Review & bundling → Automatic application`

Research tooling tests A/B design comparisons, conditional review, batched tool calls, and behavior preservation (`src/strategy.ts`, `src/tool-evolution.ts`, `src/design-study.ts`, `scripts/`). Those candidates are distinct from the single bundled default (`doc:baseline:~planning3`). Breeder never makes unauthorized model calls, modifies its own code, or retrains itself on your machine.

## Benchmark results

Bundled instruction `doc:baseline:~planning3` (`deepseek-v4.1-flash-1214`):

> Preserve existing behavior; make the smallest change and emit minimal output.

| Metric (18 paired tasks) | Baseline | `doc:baseline:~planning3` | Change |
| --- | --- | --- | --- |
| Passed | 18 / 18 | 18 / 18 | Maintained |
| Total tokens | 9,245 | 7,424 | −19.7% |
| Total elapsed time | 28,451 ms | 25,476 ms | −10.5% |

**Limits**: Measured internally against baseline (no extra instruction) on 18 holdout tasks (`benchmarks/3.25.0/`). This is not an external ranking and does not guarantee similar gains in real projects. A 100% pass rate on this small suite does not reflect general coding ability, and some tested candidates performed worse than baseline.

## Optional text review

Run on-demand text reviews using your DeepSeek account. Model-calling commands require confirming with `/breeder review confirm <code>` within 2 minutes.

| Command | Purpose |
| --- | --- |
| `/breeder` | Points to **Settings → Breeder** workflow management. |
| `/breeder doctor` | Reports session and Settings client status. |
| `/breeder review <request>` | Draft, independent review, and one revision if needed (2–3 calls). |
| `/breeder review --auto <request>` | Skips review on ≤300-char single-line transformations (1–3 calls). |
| `/breeder review --compare <request>` | Compares full review vs. conditional path on one draft (2–3 calls). |

```text
/breeder review --auto Shorten this sentence: Save your work, then reopen the window.
```

Local commands such as `/breeder review --stats`, `--rate`, and `cancel` make zero model calls. See [docs/commands.md](docs/commands.md) for all commands, including `/breeder demo` and `/breeder migrate` (which returns a plan and signature rather than migrating immediately).

## Privacy and cost

| Mode | Extra calls | Context / cost impact | API key |
| --- | --- | --- | --- |
| Bundled default | 0 | Adds prompt text (not zero input tokens; no separate calls) | No |
| Optional `/breeder review` | 1–3 per run | Uses DeepSeek account quota | No (account) |
| Developer live benchmarks | Script cap | Paid API only with approval flags | Yes (`DEEPSEEK_API_KEY`) |

For `/breeder review` only: requests are limited to 4,000 characters on verified DeepSeek V4.1 Flash 1214 account models; prior chat and project files are not read, edited, or tested. Comparison stats store no text or answers (in memory only, up to 100 session/project pairs × 100 entries, cleared on exit). Normal Harness chats follow Harness's standard file access.

## Developer docs and license

- Command reference: [docs/commands.md](docs/commands.md)
- Build from source (`bun install --frozen-lockfile`, `bun run pack:plugin`), offline scripts, and benchmarks: [docs/development.md](docs/development.md)
- License: Not specified (`LICENSE` and `package.json` `license` field are absent).
