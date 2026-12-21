<p align="center">
  <img src="icon.png" alt="Breeder" width="72" />
</p>

<h1 align="center">Breeder</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-breeder"><img src="https://img.shields.io/npm/v/dsh-breeder" alt="npm version" /></a>
</p>

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Breeder（`dsh-breeder`）为 DeepSeek Harness 提供经过基准验证的工作指令。插件会自动将随包内置的已验证指引应用到支持的对话中，用户无需自行运行实验，就能直接使用工作流对比筛选出的结果。只有通过独立评估的指令才会被纳入发行包。

## 主要功能

- **自动应用内置指引**：无需额外模型调用即可向对话添加已验证的系统指令。
- **开箱即用、无需 API 密钥**：安装后即可直接采用内置默认值。
- **灵活的用户控制**：可在 **Settings → Breeder** 中按全局或项目开启、关闭自动应用，并选择优化目标。
- **可选文本审查**：按需使用 DeepSeek 账户运行草稿、条件审查或完整审查对比。

## 安装与快速开始

直接从 npm 安装 `dsh-breeder`，无需克隆仓库或手动构建。

1. **DeepSeek Harness 界面**：打开 **Settings → Plugins**（或插件市场），添加 npm 包名 `dsh-breeder`，然后点击 **Install** 并启用。
2. **Harness CLI**：
   ```sh
   dsh plugin --profile web add dsh-breeder
   ```
3. 重启 DeepSeek Harness 并打开一个项目会话。
4. 在 **Settings → Breeder** 中确认自动指引已开启。

内置指令应用、**Settings → Breeder**、`/breeder doctor` 和 `/breeder review` 不需要 Bun。Bun 仅用于工作流管理界面、`/breeder demo`/`race`/`status`/`migrate`、源码构建和基准脚本。

## 自动应用方式

自动指引**默认开启**。当会话打开了绝对路径的项目目录、当前模型匹配 `deepseek-v4.1-flash-1214`（也与 `deepseek` 或 `deepseek-account` 下的 `deepseek-flash` 别名共享），且没有更高优先级规则覆盖时，插件会自动应用内置指令。

优先级从高到低如下：

1. 正在进行的在线对比或路由实验
2. 项目或任务类型中已批准的按模型策略
3. 项目已批准的策略栈
4. 保留的回滚状态或 `BREEDER_GOAL` 环境变量
5. 自动应用开关（设为 **Off** 即停止注入）
6. 匹配的内置默认指令

如需关闭，可在 **Settings → Breeder** 中将**所有项目默认值**或**当前项目**设为 **Off**（下一轮对话生效）。**恢复推荐设置**会在保留已有批准记录的前提下重新开启共享默认值并移除项目覆盖。

## 质量、均衡与节能设置

当同一任务存在多条候选指令时，**Settings → Breeder** 中的 **Quality（质量）**、**Balanced（均衡）** 和 **Economy（节能）** 用于决定排序方式：

- **Quality**：通过数 → 最低单任务峰值令牌 → 总令牌
- **Balanced**：通过数 → 总令牌
- **Economy**：总令牌 → 通过数

当前发行包只内置了**一条** `general` 范围的已验证指令（`doc:baseline:~planning3`），因此三个目标目前会选中同一条指令。

## 流程演化与验证方式

指令在用户日常对话之外按以下受控流程迭代：

`生成候选 → 对比现有基线 → 独立留出任务验证 → 重复运行与回归检查 → 筛选胜出指令 → 审核后内置打包 → 自动应用到用户对话`

研究工具（`src/strategy.ts`、`src/tool-evolution.ts`、`src/design-study.ts`、`scripts/`）用于探索 A/B 设计对比、条件审查、批量工具调用和既有行为保留等方案。这些实验候选与当前内置默认指令（`doc:baseline:~planning3`）相互独立。插件不会在用户设备上擅自调用模型、修改自身代码或在线自我训练。

## 已验证基准结果

内置指令 `doc:baseline:~planning3`（`deepseek-v4.1-flash-1214`）：

> Preserve existing behavior; make the smallest change and emit minimal output.

| 指标（18 个配对任务） | 基线（无额外指令） | `doc:baseline:~planning3` | 变化 |
| --- | --- | --- | --- |
| 通过任务 | 18 / 18 | 18 / 18 | 保持 |
| 总令牌 | 9,245 | 7,424 | −19.7% |
| 总耗时 | 28,451 ms | 25,476 ms | −10.5% |

**局限说明**：以上数据来自内部 18 个留出任务（`benchmarks/3.25.0/`）与基线的配对比较，并非外部公开榜单成绩，也不能保证在所有真实项目中获得同样幅度的收益。小规模任务集的 100% 通过率不代表通用编程能力；同一评估中部分候选表现劣于基线或消耗更多令牌。

## 可选文本审查

可按需使用已连接的 DeepSeek 账户运行文本审查。涉及模型调用的命令需在 2 分钟内执行 `/breeder review confirm <code>` 确认后才会开始。

| 命令 | 用途 |
| --- | --- |
| `/breeder` | 提示前往 **Settings → Breeder** 打开工作流管理。 |
| `/breeder doctor` | 检查会话与 Settings 客户端连接状态。 |
| `/breeder review <request>` | 生成草稿、独立审查并在需要时修订一次（2–3 次调用）。 |
| `/breeder review --auto <request>` | 对 ≤300 字符的单行文本转换跳过审查（1–3 次调用）。 |
| `/breeder review --compare <request>` | 在同一草稿上对比完整审查与条件路径（2–3 次调用）。 |

```text
/breeder review --auto 精简这句话：保存当前工作后再重新打开窗口。
```

`/breeder review --stats`、`--rate`、`cancel` 等本地命令不调用模型。包括 `/breeder demo` 和只返回计划与签名的 `/breeder migrate` 在内的完整命令说明，请参阅 [docs/commands.md](docs/commands.md)。

## 隐私与费用

| 模式 | 额外模型调用 | 上下文 / 费用影响 | 需要 API 密钥 |
| --- | --- | --- | --- |
| 内置默认指令 | 0 次 | 指令文本会加入系统提示（输入令牌并非为 0，无额外调用） | 否 |
| 可选 `/breeder review` | 每次 1–3 次 | 消耗 DeepSeek 账户额度 | 否（使用账户） |
| 开发者在线基准 | 视脚本上限而定 | 仅在提供显式批准参数时产生 API 费用 | 是（`DEEPSEEK_API_KEY`） |

仅针对 `/breeder review` 功能：请求长度不超过 4,000 字符，仅使用经验证的 DeepSeek V4.1 Flash 1214 账户模型，不会读取历史对话或项目文件，也不会修改文件或运行测试。比较统计仅在内存中保留（最多 100 个会话/项目组合 × 100 条记录），不保存请求与答案原文，退出时清空。普通 Harness 对话继续遵循 Harness 的常规文件访问机制。

## 开发者文档与许可证

- 完整命令参考：[docs/commands.md](docs/commands.md)
- 源码构建（`bun install --frozen-lockfile`、`bun run pack:plugin`）、离线脚本与基准指南：[docs/development.md](docs/development.md)
- 许可证：未指定（仓库中不存在 `LICENSE` 文件，`package.json` 也未声明 `license` 字段）。
