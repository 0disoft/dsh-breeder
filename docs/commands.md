# Command Reference

Complete reference for DeepSeek Harness `/breeder` commands and text review options. For installation and everyday use, see [README.md](../README.md).

## Harness commands

Most `/breeder` commands require an open project session whose working directory (`cwd`) is an absolute path. `/breeder doctor` and `/breeder lang <code>` run without a project directory.

Commands marked **Bun** spawn local scripts (`scripts/workflow.ts` or `scripts/manager.ts`) and require Bun to be available.

| Command | Behavior | Requires Bun |
| --- | --- | --- |
| `/breeder` | Directs you to **Settings → Breeder** to open workflow management. | No (opening manager UI uses Bun) |
| `/breeder demo` | Runs `scripts/workflow.ts demo <cwd>`, replaying bundled offline workflow data (`fixture` model, 0 requests). Not a live benchmark. | Yes |
| `/breeder race` | Runs `scripts/workflow.ts race <cwd>` using the project's workflow comparison path (offline replay when no live config is provided). | Yes |
| `/breeder status` | Runs `scripts/workflow.ts status <cwd>` to display stored v3 workflow state, releases, pending resumes, and environment info. | Yes |
| `/breeder migrate` | Runs `scripts/workflow.ts migrate <cwd>`. Without an approval signature, returns a migration **plan and signature** only; it does not immediately apply the migration. | Yes |
| `/breeder run <arg>` | Queues a run request (1–1,000 characters) for the manager UI in **Settings → Breeder**. | Manager UI uses Bun |
| `/breeder compare <arg>` | Queues a comparison request (1–1,000 characters) for the manager UI in **Settings → Breeder**. | Manager UI uses Bun |
| `/breeder verify <arg>` | Queues a verification request (1–1,000 characters) for the manager UI in **Settings → Breeder**. | Manager UI uses Bun |
| `/breeder review ...` | Runs chat text review and comparison commands listed below. | No |
| `/breeder doctor` | Reports project session availability and Settings client connection status (`desktop` / `web`). | No |
| `/breeder lang <code>` | Sets the session output language (`en`, `ko`, `zh-Hans`, `hi`, `es`, `fr`). | No |
| `/breeder stop` | Requests shutdown of the active manager server process for the current session and project. | No |

Note: `/breeder migrate` via chat does not accept an approval argument. Applying an import snapshot requires passing the returned signature to the workflow service (`scripts/workflow-service.ts`).

## Text review commands

Chat text review commands fall into two groups: **model-calling commands** (require confirmation before calling a model) and **local commands** (no model call, no confirmation step).

### Model-calling commands (confirmation required)

Running any command below prints the selected model, call estimate, routing reason, and an 8-character confirmation code. Execute `/breeder review confirm <code>` in the same session and project within **2 minutes** to start model calls.

| Command | Behavior | Model calls |
| --- | --- | --- |
| `/breeder review <request>` | Generates a draft, runs an independent review, and revises once if the review returns an issue. | 2–3 |
| `/breeder review --single <request>` | Generates a draft only, without review. | 1 |
| `/breeder review --auto <request>` | Uses local rules (`reviewRoute` in `src/chat-review.ts`). Single-line transformation requests up to 300 characters skip review; prompts with numbers, code markers, braces, newlines, constraints, or uncertainty run review. | 1–3 |
| `/breeder review --compare <request>` | Runs full review and compares its answer and usage with the conditional path on the same draft. | 2–3 |
| `/breeder review confirm <code>` | Confirms and executes the pending review plan. | As shown in preview |

Constraints for model-calling commands:

- Maximum request length: 4,000 characters.
- Account model requirement: `deepseek-account` model verified by `verifiedFlash` (`deepseek-v4.1-flash-1214` ID, or `deepseek-flash` alias with `DeepSeek-V4.1-Flash` / `1214` metadata), preferring the pinned ID.
- Timeout: 120 seconds per run.
- Scope: sends only the request text and generated draft (plus review comments during revision). Does not read prior conversation history or project files, modify files, or run tests. Revisions are not reviewed again.
- Cancellation or failure after a call begins may still incur account usage.

### Local commands (no model call)

| Command | Behavior |
| --- | --- |
| `/breeder review cancel` | Clears a pending confirmation plan or aborts an active review request in the current session. |
| `/breeder review --rate <code> <rating>` | Rates a completed comparison as `both`, `full`, `auto`, or `neither`. Identical answers accept only `both` or `neither`. |
| `/breeder review --draft <code> <pass\|fail>` | Rates the pre-revision draft when `--compare` ran full review, revised the answer, and `--auto` also selected review. |
| `/breeder review --stats` | Displays completed comparison counts, user-rated success rates, mean calls/tokens/latency, estimated token savings, and up to 5 recent interrupted runs. |
| `/breeder review --clear` | Clears stored comparison and interruption records for the current session and project. |

### Statistics and storage limits

- Request text and answers are never stored in comparison statistics.
- Completed comparisons and interrupted runs are kept in memory only, capped at 100 session/project combinations with the latest 100 entries each. Data is lost when the plugin exits.
- Token and latency averages include only completed comparisons; interrupted, timed-out, cancelled, or failed runs are excluded from averages and listed separately in `--stats`.
- Success rates include only entries you rated directly.
- When both paths return the same answer, that result is reused.
- When at least 5 rated short-transformation comparisons have `--single` draft data, conditional 1-call execution, no `full`-only win, at least one `auto` or `both` rating, and positive total token savings, `--stats` notes that conditional review is recommended for rated short transformations.
- Keyword routing rules are heuristic and may misclassify actual task difficulty.
- **Settings → Breeder** displays up to 10 comparisons per page for the current session and project. Viewing or rating in Settings does not call a model or transmit answer text to the Settings screen.
