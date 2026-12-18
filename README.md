# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

dsh-breeder is an experimental DeepSeek Harness plugin for comparing task strategies on the same request. It helps you choose a review method, inspect the tradeoffs and validate results on fresh tasks before using anything in a project.

## Install from source

Use Bun and a compatible DeepSeek Harness desktop build. From the repository root run `bun install --frozen-lockfile` then `bun run pack:plugin`. In Harness install the generated `.cache/dsh-breeder-<version>.tgz` as a local plugin, restart, and open a project session.

## First steps

The plugin needs an open project session. Run `/breeder` to open the manager. `/breeder demo` replays bundled data offline and is not a real performance measurement. You can also run `bun run ui` for a standalone interface.

Experimental features and approval policies are managed with `/breeder` commands in the conversation. Open **Settings → Breeder** to see the last system instruction for the current session, bundled default instructions (currently empty in this version) and review comparison ratings. Changes to automatic built-in defaults apply from the next conversation turn. The last instruction is kept in memory for up to 100 sessions and is lost on restart.

## Text review commands

| Command | What it does | Cost |
| --- | --- | --- |
| `/breeder review <request>` | Draft plus an independent review, then one revision if needed. Confirm with `/breeder review confirm <code>` within 2 minutes in the same project session. | Up to 3 model calls |
| `/breeder review --auto <request>` | Local rules decide whether review runs. Prompts up to 300 characters classified as a single-line sentence transformation make 1 call. Numbers, code, constraints or uncertainty use the 2 to 3 call flow. | 1 to 3 calls |
| `/breeder review --compare <request>` | Runs always-review and compares its answer and usage with the conditional path on the same draft. | Up to 3 calls |
| `/breeder review --rate <code> <rating>` | Rates a comparison. Ratings are `both`, `full`, `auto` or `neither`. Identical answers allow only `both` or `neither`. | No model call |
| `/breeder review --stats` | Shows completed comparison statistics and user ratings for the current session and project. | No model call |
| `/breeder review --clear` | Clears statistics for the current scope. | No model call |

Review requests must be 4,000 characters or fewer. The account needs a model explicitly assigned to V4.1 Flash 1214. Review does not read earlier conversation or project files, does not modify files and does not run tests. The request and draft are sent to the model, and review comments are also sent for a revision. A revision is not reviewed again. Calls already started may incur account usage.

## Privacy and limits

Request text and answers are not stored in statistics. Comparison statistics are held in memory only for up to 100 session and project combinations, each with the latest 100 entries, and disappear when the plugin exits. Settings shows comparisons for the current session and project, 10 at a time. Review comparison views in Settings do not call a model or send answer content to the settings screen.

## Validate before use

The plugin does not automatically grade quality or approve a deployment policy. Experiment freely, compare results, validate on fresh tasks and approve per project before real use. Keyword rules may not match actual difficulty. Statistics cover only completed comparisons. Success rate uses only entries you rated directly. Token and time averages use all completed comparisons, and interrupted or failed calls are excluded. If both paths produce the same answer, that result is reused.
