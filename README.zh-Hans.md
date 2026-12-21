# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

`dsh-breeder` 是一个实验性的 DeepSeek Harness 插件，用于在应用到项目之前，针对同一请求比较任务指令和审查策略。

## 功能

- **对话文本审查与比较**：在项目会话中运行仅草稿、条件审查或完整审查修订流程，基于同一草稿比较结果并记录用户评分。
- **内置默认指令**：包含适用于 `deepseek-v4.1-flash-1214`（`general` 范围）的已验证系统提示指令，可在 **Settings → Breeder** 中管理偏好。
- **工作流管理 UI**：在 Harness 内或独立本地管理器（`bun run ui`）中查看会话、运行记录、审批状态和项目设置。
- **离线基准与演化脚本**：在本地回放固定测试数据和 QuickJS 隔离任务。除非通过 CLI 参数显式批准，否则不会执行付费模型调用。

## 安装

需要 [Bun](https://bun.sh) 和兼容的 DeepSeek Harness 桌面版。

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

在 DeepSeek Harness 中将生成的 `.cache/dsh-breeder-<version>.tgz` 安装为本地插件，重启应用并打开一个项目会话。

## 用法

### Harness 命令

在已打开的项目会话中运行 `/breeder`。`/breeder doctor` 和 `/breeder lang <code>` 在没有打开项目目录时也可使用。

| 命令 | 行为 |
| --- | --- |
| `/breeder` | 提示前往 **Settings → Breeder** 打开工作流管理。 |
| `/breeder demo` | 回放内置离线工作流数据（非实际性能基准）。 |
| `/breeder race` | 对当前项目目录运行工作流比较。 |
| `/breeder status` | 显示当前项目目录保存的工作流状态。 |
| `/breeder migrate` | 对当前项目目录执行工作流迁移。 |
| `/breeder run <arg>` | 将运行请求加入队列，供 **Settings → Breeder** 管理器处理。 |
| `/breeder compare <arg>` | 将比较请求加入队列，供 **Settings → Breeder** 管理器处理。 |
| `/breeder verify <arg>` | 将验证请求加入队列，供 **Settings → Breeder** 管理器处理。 |
| `/breeder review ...` | 执行对话文本审查与比较命令（见下表）。 |
| `/breeder doctor` | 报告会话与 Settings 客户端的连接状态。 |
| `/breeder lang <code>` | 设置当前会话的输出语言（`en`、`ko`、`zh-Hans`、`hi`、`es`、`fr`）。 |
| `/breeder stop` | 请求停止当前会话的活动管理服务器。 |

### 文本审查命令

审查命令需要在同一会话和项目中于 2 分钟内确认后才会执行。

| 命令 | 行为 | 模型调用 |
| --- | --- | --- |
| `/breeder review <request>` | 生成草稿并执行独立审查，如有问题则修订一次。 | 2–3 次 |
| `/breeder review --single <request>` | 仅生成草稿，不执行审查。 | 1 次 |
| `/breeder review --auto <request>` | 通过本地规则决定是否审查：不超过 300 字符的单行句子转换跳过审查；包含数字、代码、约束条件或不确定性时执行审查。 | 1–3 次 |
| `/breeder review --compare <request>` | 执行完整审查，并在同一草稿上与条件路径比较结果。 | 2–3 次 |
| `/breeder review confirm <code>` | 确认并执行待处理的审查请求。 | 以预览显示为准 |
| `/breeder review cancel` | 取消待处理或运行中的审查请求。 | 0 次 |
| `/breeder review --rate <code> <rating>` | 将比较结果评为 `both`、`full`、`auto` 或 `neither`（答案相同时仅允许 `both` 或 `neither`）。 | 0 次 |
| `/breeder review --draft <code> <pass\|fail>` | 当完整审查执行了修订且 `--auto` 也运行了审查时，单独评价修订前的草稿。 | 0 次 |
| `/breeder review --stats` | 显示当前会话和项目中已完成的比较统计、用户评分以及最近的中断记录。 | 0 次 |
| `/breeder review --clear` | 清除当前会话和项目中保存的比较与中断统计。 | 0 次 |

### Settings 面板

打开 **Settings → Breeder** 可查看：

- 当前会话最后一次应用的系统指令（最多在内存中保留 100 个会话）。
- 内置默认指令以及按会话设置的任务和目标偏好（更改从下一轮对话起生效）。
- 当前会话和项目的审查比较记录（每次显示 10 条）及评分操作。

在 Settings 中查看或评分比较记录不会调用模型，也不会将答案正文发送到设置界面。

### 独立 UI 与 CLI

运行 `bun run ui`（或 `Breeder.cmd` / `Breeder.sh`）可启动独立本地管理器。

| 命令 | 用途 |
| --- | --- |
| `bun run build` | 将插件包和客户端脚本构建到 `dist/`。 |
| `bun run doctor` | 检查 QuickJS WASM 隔离并运行 1 个离线回放任务。 |
| `bun run benchmark` | 运行离线测试数据基准（`scripts/benchmark.ts`）。 |
| `bun run benchmark:policies` | 在仓库缺陷修复任务上比较提示词与批量工具调用策略。 |
| `bun run benchmark:repository` | 在固定的 Git 回归任务上评估设计比较策略。 |
| `bun run evolve:tools` | 评估工具使用策略变体。 |
| `bun run evolve:design` | 比较实现前的单设计与 A/B 设计规划。 |
| `bun run evolve:adaptive` | 根据任务复杂度使用隔离探针路由设计比较。 |
| `bun run check:release` | 校验 `VERSION`、内置目录完整性、归档内容以及离线加载。 |

基准和演化脚本默认仅执行离线回放。实际 API 运行需要 `DEEPSEEK_API_KEY`、`--approve-paid` 和 `--max-cost <USD>`。`benchmark:policies` 和 `benchmark:repository` 在发送仓库代码片段之前还需要 `--approve-sources <suite-hash>`。

## 内置默认指令

`src/default-catalog.json` 包含 1 条适用于 `deepseek-v4.1-flash-1214` 的已验证 `general` 指令（`doc:baseline:~planning3`）：

> Preserve existing behavior; make the smallest change and emit minimal output.

| 指标（18 个配对任务） | 基线（Baseline） | 候选（Candidate） |
| --- | --- | --- |
| 通过 | 18 / 18 | 18 / 18 |
| 总令牌数 | 9,245 | 7,424 |
| 耗时 | 28,451 ms | 25,476 ms |

## 隐私与限制

- **模型要求**：对话审查仅接受 `deepseek-account` 中已验证为 DeepSeek V4.1 Flash 1214 的模型（固定 ID `deepseek-v4.1-flash-1214`，或带有 `DeepSeek-V4.1-Flash` / `1214` 元数据的 `deepseek-flash` 别名），并优先选择固定 ID。
- **请求范围**：审查提示不得超过 4,000 字符。审查不会读取之前的对话或项目文件，不会修改文件，也不会运行测试。提示和草稿会发送给模型；修订时也会发送审查意见。修订后的内容不会再次审查。
- **内存存储**：统计信息中不会保存请求文本和答案。已完成的比较和中断记录仅在内存中保留，最多 100 个会话/项目组合（每组最新 100 条），退出时清空。
- **指标与计费**：中断或失败的调用不计入令牌和耗时平均值，但已启动的调用仍可能消耗账户额度。成功率仅基于直接评分的条目。两条路径输出相同时会复用同一结果。
- **无自动批准**：关键词路由为启发式规则，可能无法匹配实际难度。插件不会自动评估答案质量或批准部署策略。
