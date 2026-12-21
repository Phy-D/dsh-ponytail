# Ponytail for DeepSeek Harness (DSH) · Phy-D Fork

> 上游原版：[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)（MIT，作者 Dietrich Gebert 与贡献者）。
> DSH 适配版上游：[KratosLee-6/dsh-ponytail](https://github.com/KratosLee-6/dsh-ponytail)（npm 包名 `dsh-ponytail-kratos`）。
> 本仓库是 [Phy-D/dsh-ponytail](https://github.com/Phy-D/dsh-ponytail)，Fork 自 KratosLee-6/dsh-ponytail，保留原 MIT License、作者署名及与上游的关联；包名改为 `dsh-ponytail-phy-d`，**仅通过 GitHub Release 分发，不发布 npm**，不占用原作者的 npm 包名与发布渠道。
> 上游原版 README 见 [README.upstream.md](README.upstream.md)。

## 项目介绍

Ponytail 让 AI 编程 Agent 像一位「最懒的资深开发」思考：**最好的代码是没写出来的代码**。详细规则、等级说明和原始基准见上游仓库与 `skills/ponytail/SKILL.md`；本仓库不修改 Ponytail 上游规则、七个专项 Skill 或过滤逻辑。

### 这个 Fork 为 DSH 做了什么

- **系统提示词注入**：按当前会话的有效等级，把上游规则（`skills/ponytail/SKILL.md` 经上游 `filterSkillBodyForMode` 过滤）作为 DSH 系统提示词小节 `ponytail:instructions` 注入；`off` 时撤下，不占用固定提示词。
- **默认关闭**：本插件未配置时的内置默认等级是 **`off`**。全局默认仍可由 `/ponytail default <mode>`、`PONYTAIL_DEFAULT_MODE` 或 profile 的 `defaultMode` 配置改变。
- **会话级模式持久化**（本 Fork 的主要改动）：`/ponytail lite|full|ultra|off` 把该会话的独立模式写入 DSH 原生 `ctx.storageDomain`（域 `ponytail_session_modes`，键为稳定会话 ID），DSH 重启、插件热重载或重新打开历史会话后自动恢复，不影响其他会话。
- **`/ponytail` 命令**：
  - `/ponytail lite|full|ultra|off`：为当前会话保存独立模式（显式 `off` 也会保存，与「未单独设置」不同）；
  - `/ponytail reset`：清除当前会话的独立模式，使其重新继承全局默认模式；
  - `/ponytail status`：显示当前有效模式、它来自独立设置还是继承、全局默认模式，以及当前会话是否存在独立设置；
  - `/ponytail default <mode>`：把全局默认等级写回上游配置文件（`$XDG_CONFIG_HOME/ponytail/config.json`；Windows 默认 `%APPDATA%\ponytail\config.json`，macOS/Linux 默认 `~/.config/ponytail/config.json`）；
  - 无参数：当前有效等级已开启时等同 `status`；为 `off` 时按默认等级开启（默认也是 `off` 时开启为 `full`），与上游原适配版一致。
- **自然语言关闭**：整条用户消息仅为 `stop ponytail` 或 `normal mode` 时，自动为当前会话保存显式 `off`，并在当前回合的下一步提示词组装前立即生效。
- **内置技能**：把上游 7 个技能注册为 DSH runtime skills（`ponytail`、`ponytail-review`、`ponytail-audit`、`ponytail-debt`、`ponytail-gain`、`ponytail-help`、`ponytail-task-to-pr`），不重复安装上游 Skill，也不增加额外 Tool 或 UI。
- **复用上游逻辑**：等级规范化、去激活判断、上游配置写入和指令过滤直接 `require` 上游的 `hooks/ponytail-config.js` 与 `hooks/ponytail-instructions.js`；规则文本只有上游一份。

## 安装

要求：DSH `^0.3.0-rc.4`（见 `package.json` 的 `engines.dsh`）、Node.js >= 20。运行时依赖 `zod` 由 DSH 插件管理器随包安装；`@deepseek-ai/dsh-storage-domain` 是 DSH 安装自带的宿主能力（peer，不会额外安装第二份 DSH）。

> 本 Fork 没有发布 npm 包。请不要执行 `dsh plugin add dsh-ponytail-kratos`（那是原适配版）。如果之前装过上游 Ponytail 或原 DSH 适配版，请先在 **插件** 页停用/移除，避免同一插件行、技能或提示词重复注册。

### 方式一：DSH 插件页面

1. 打开 DSH → **插件** → **添加插件**。
2. 输入本仓库地址 `https://github.com/Phy-D/dsh-ponytail`、某个 Release 资产地址，或本地克隆目录。
3. 在插件列表确认 `Ponytail` 已启用（内部行 id 为 `ponytail`）。

### 方式二：DSH 原生插件管理 / `dsh plugin`

从 GitHub Release 安装（示例为 v5.5.1，后续版本替换版本号即可）：

```bash
dsh plugin --profile desktop add https://github.com/Phy-D/dsh-ponytail/releases/download/v5.5.1/dsh-ponytail-phy-d-5.5.1.tgz
```

或直接使用 Git 源：

```bash
dsh plugin --profile desktop add github:Phy-D/dsh-ponytail#v5.5.1
```

在 Agent 内也可用 DSH 原生 `plugin_manager` 的 `install_bundle` 安装。若希望之后用 `updateBundle` 原地升级，请安装**固定到完整 40 位提交 SHA** 的 Git 规格（例如 `github:Phy-D/dsh-ponytail#<40位commit>`）；DSH 只会把完整 SHA 的 Git 规格标记为可更新。Release 标签 `v5.5.0` 指向该提交，可从 Release 页面或 `git ls-remote` 取得 SHA。

本地开发安装可直接传克隆目录路径；修改后在 DSH 插件页对 `Ponytail` 重新启用（或由插件管理器重新组合 profile）即可热重载，无需手动改写 profile 文件。若某个 DSH 版本没有启用 HMR，才需要由用户自行重启 DSH。

### 安装后设置全局默认

本插件安装后新会话默认就是 `off`。如需把「全局默认 = off」显式持久化到上游共享配置文件，在任意会话执行一次：

```text
/ponytail default off
```

## 使用

- 新会话默认等级 `off`，不会注入 Ponytail 指令。
- 切换当前会话：`/ponytail lite`、`/ponytail full`、`/ponytail ultra`；关闭：`/ponytail off`。设置会按会话 ID 持久化，重启、热重载或重开历史会话后恢复。
- **命令后直接带消息**（与 DSH 一等命令 `/plan`、`/goal` 的习惯一致）：`/ponytail full 你好` 或中文输入法自然的 `/ponytail full，你好`。插件会先保存模式，成功后再把 `你好` 作为一条普通用户消息（`source.kind = 'user'`）发给模型；空格、中英文逗号/句号/分号/冒号/问号/感叹号/顿号都可作为模式与消息的分隔。模式写入失败时不会发送消息。仅尾随标点（如 `/ponytail full。`）仍只设置模式。
- `status`、`reset`、`default <mode>` 必须单独发送，后面带文字会得到明确错误而不会静默丢弃；`fullish` 这类未知模式仍报 `Unknown ponytail mode`。
- **为什么 `/ponytail ... 你好` 会被当成命令**：DSH 会把行首的 `/ponytail` 变成原子的命令 chip，整行交给命令处理器，而不会自动拆成“命令 + 聊天消息”。因此想聊天时不要保留命令 chip；想一步完成“设模式 + 发消息”请用上面的 `/ponytail <mode> <消息>`；若只想发 `你好`，先删掉整个命令 chip（第一次 Backspace 选中 chip，第二次删除）再输入。这是 DSH 的命令/聊天边界，不是插件吞消息。
- 查看状态：`/ponytail` 或 `/ponytail status`：
  - 继承默认：`Ponytail: current lite (inherited) • default lite • session override: none`
  - 有独立设置：`Ponytail: current full (session override) • default off • session override: full`
  - 显式关闭：`Ponytail: current off (session override) • default lite • session override: off`
- 清除当前会话独立设置：`/ponytail reset`；之后该会话重新继承全局默认（若全局默认是 `off`，就是 `off`；若全局默认是 `lite`，就是 `lite`）。
- 设定全局默认：`/ponytail default lite`（写入上游共享配置文件，新会话和未单独设置的老会话生效；已显式设置的会话不受影响）。
- 技能命令：`/ponytail-review`、`/ponytail-audit`、`/ponytail-debt`、`/ponytail-gain`、`/ponytail-help`、`/ponytail-task-to-pr`；模型在任务匹配时也会自动调用相应技能。

### 默认等级解析顺序

1. profile 插件行的 `config.defaultMode`（固定最高优先级）；
2. 环境变量 `PONYTAIL_DEFAULT_MODE`；
3. 上游配置文件 `config.json` 的 `defaultMode`（由 `/ponytail default` 写入）；
4. 本适配层内置默认 `off`。

上游 `hooks/ponytail-config.js` 自身仍保持原样（其下游平台默认仍为 `full`）；DSH 插件只在适配层把未配置时的回退改为 `off`，不修改上游文件。

### 配置

插件行 id 为 `ponytail`，默认无需配置。如需固定默认等级（优先于环境变量和上游配置文件），在 profile patch 中覆盖该行的 `config`：

```yaml
- id: ponytail
  name: 'dsh-ponytail-phy-d/dsh'
  config:
    defaultMode: full   # off | lite | full | ultra
```

## 会话模式持久化实现

- 使用 DSH 原生 `ctx.storageDomain.open()` 打开声明式存储域 `ponytail_session_modes`（`defineDomain` + `domainTable` + zod 校验），表 `sessions` 采用 `per-record`：每个会话一条记录 `{ "mode": "off" | "lite" | "full" | "ultra" }`，键是 DSH `session.id`（稳定唯一）。
- 在 DSH Desktop 默认的 `storage-json` 后端下，记录落在 DSH home 的 `storages/ponytail_session_modes/sessions/<sessionId>.json`（例如 Windows：`%USERPROFILE%\.dsh\storages\ponytail_session_modes\sessions\`）。具体介质由 DSH 的 storage 配置决定。
- 全局默认模式仍由上游配置文件管理，与会话记录完全独立；`reset` 删除会话记录而不是写入某个模式，因此「显式 Off」与「继承默认」可区分。
- DSH 的存储域为每个域维护单条写入链，`put/delete` 在持久化完成后才 resolve；插件在写成功后才报告成功，天然串行化并发写入。自然语言关闭使用一个短生命周期的内存 pending 覆盖保证下一步提示词立即生效，写入完成后清除。
- 清理：插件加载/热重载时用 `sessionPersistence.list()` 与当前 live sessions 的 ID 集合核对，删除已不存在会话的记录；任一注册表不可读时跳过清理而不是误删。当前 DSH 没有向插件广播「会话已删除」的事件，因此运行中删除会话留下的记录会在下次插件加载、热重载或 DSH 重启时清理。
- 单个损坏记录：存储域配置 `invalidRecords: 'backup-and-skip'`，由后端把损坏记录备份移走后跳过，不影响其他会话；整个存储域无法打开或写入失败时，插件仍加载默认提示词与技能，命令返回明确错误（状态显示 `session override: unavailable` 或报错），不崩溃、不伪报成功。

更详细的设计与测试矩阵见 [docs/dsh-persistence.md](docs/dsh-persistence.md)。

## 与上游 KratosLee-6/dsh-ponytail 的差异

| 项目 | 原 DSH 适配版 | 本 Fork |
| --- | --- | --- |
| 包名 / 分发 | `dsh-ponytail-kratos`，npm 公开包 | `dsh-ponytail-phy-d`，`private: true`，仅 GitHub 仓库 / Release；不改动、不占用原 npm 包 |
| 未配置默认等级 | 跟随上游默认 `full` | DSH 适配层默认 `off`（新会话默认关闭）；仍可用环境变量、上游配置或行配置覆盖 |
| 会话模式存储 | `WeakMap` 按会话对象保存，重启即丢 | DSH 原生 `storageDomain` 按稳定 `session.id` 持久化，重启/热重载/重开历史会话恢复 |
| `/ponytail reset` | 无 | 清除当前会话独立设置，重新继承全局默认 |
| `/ponytail status` | 只显示当前与默认 | 显示有效模式、继承/独立来源、全局默认、独立设置值（或 `none` / `unavailable`） |
| 自然语言关闭 | 只改内存 | 保存显式 `off` 并立即生效 |
| 删除会话残留 | 无 | 加载/重载时按 DSH 会话清单清理 |
| 存储异常 | 无持久化 | 写入/删除失败返回错误且不伪报成功；单条损坏记录备份跳过；整域不可用降级为默认模式 |
| 依赖与发布 | 无额外依赖，npm publish workflow | 运行时 `zod` + DSH 自带 `@deepseek-ai/dsh-storage-domain` peer；关闭 fork 中的 npm publish（仅原仓库可发布） |

上游规则、七个 Skill 原文、`hooks/ponytail-config.js`、`hooks/ponytail-instructions.js` 均未改动。

## 测试

```bash
npm ci --no-audit --no-fund   # 安装 zod 与 @deepseek-ai/dsh-storage-domain（仅测试/运行所需）
npm test                      # 全部上游测试 + DSH 适配与持久化测试
node --test tests/dsh.test.js tests/dsh-persistence.test.js   # 仅 DSH 相关测试
```

- `tests/dsh.test.js`：技能加载、默认 `off`、模式切换、命令语法与状态文本、全局默认持久化、`reset` 与显式 `off` 的区别、自然语言关闭、配置校验、存储不可用降级。
- `tests/dsh-persistence.test.js`：使用**真实的 `@deepseek-ai/dsh-storage-domain`** `DomainFacility` + 内存 `KvFacet` 后端覆盖：A=full / B=ultra / C=默认 off 互不影响；热重载与模拟重启后恢复；新会话仍 off；修改全局默认时显式会话不受影响、未设置会话继承；`reset`；并发写入；写入/删除/自然语言取消失败；单条损坏记录备份跳过；删除会话后的残留清理；热重载后只有一个提示词小节/一个命令/七个技能、Full 指令文本与上游过滤结果完全一致且 Off 无固定 Token 开销。
- `tests/dsh-helpers.js`：上述测试共用的 Cordis 风格模拟上下文与可注入故障的内存 `KvFacet`（不是生产代码）。

本地实装验收（2026-12-20）：在 DSH Desktop 0.3.0-rc.4 上通过 CUA 控制 GUI 创建三个真实会话并分别设为 Full / Ultra / 继承 Off，真实重启 Electron 主进程与 Host 后历史会话分别恢复原模式、新会话仍为 Off；随后实测修改全局默认、`/ponytail reset`、显式 Off 与继承的区别，最终恢复全局默认 `off` 并清理测试覆盖记录。证据与步骤见 [docs/dsh-persistence.md](docs/dsh-persistence.md) §6。

5.5.1 补充实测（2026-12-21）：热升级到 `v5.5.1` 后在真实 GUI 新会话输入 `/ponytail full，你好`，命令返回 `Ponytail mode set to full; message sent.`，用户消息 `你好` 和模型回复均正常出现；随后 `/ponytail reset` 清除测试覆盖并恢复默认 `off`。

测试矩阵与本地验收记录见 [docs/dsh-persistence.md](docs/dsh-persistence.md)。注意：上游 `tests/correctness.test.js` 需要 Python `pandas`，`tests/hooks.test.js` 在缺少 POSIX shell 工具的 Windows 环境有既有平台差异；在具备依赖的 Linux CI 上应全量运行 `npm test`。

## 已知限制

- 必须运行支持 `ctx.storageDomain` 的 DSH `^0.3.0-rc.4`；在无该服务的旧版 DSH 上插件不会激活（`inject` 声明了它）。如果存储域后端整体不可用，会话模式无法保存，插件降级为只提供默认模式，不会回退到易丢的内存保存并谎报持久化。
- 会话删除清理是惰性的（下次加载/热重载/重启），因为当前 DSH 未提供会话删除事件；被删除会话的记录在此之前会留在存储域中，但不会影响其他会话。
- 持久化绑定 DSH `session.id`；同一个会话 ID 若被导入到另一个 DSH home，不会自动携带原 home 的存储域记录。
- 无参数 `/ponytail` 在默认 `off` 时会话仍会开启 `full`（沿用原适配版语法），这不是默认行为变化；仅影响显式执行该命令的会话。
- 原适配版的其他限制仍在：只适配 DSH 的提示词注入、`/ponytail` 命令与技能注册；未适配状态栏 band、成本看板、webhook、Claude Code hooks/statusline、Pi/Hermes 扩展、OpenCode 插件等上游其他平台能力（对应文件仍留在仓库中，DSH 不加载）。
- `docs/dsh-go-market*.md/json` 是从原适配版继承的历史上架材料，本 Fork 不提交市场、不发布 npm，不应把其中的旧包名当作本 Fork 的安装目标。

## 实现文件

| 路径 | 作用 |
| --- | --- |
| `dsh/index.mjs` | DSH Host 插件：持久化会话模式、系统提示词小节、`/ponytail` 命令（含 `reset` / `status`）、7 个 runtime skills |
| `dsh/cordis.patch.yml` | bundle patch：向 profile 插入 `ponytail` 插件行（包名 `dsh-ponytail-phy-d/dsh`） |
| `dsh/locale/en.json`、`dsh/locale/zh.json` | 插件管理器中显示的名称与说明 |
| `tests/dsh.test.js`、`tests/dsh-persistence.test.js`、`tests/dsh-helpers.js` | 适配层与持久化测试及测试辅助 |
| `docs/dsh-persistence.md` | 持久化设计、状态/清理语义、测试矩阵 |
| `CHANGELOG.md` | 变更记录（含 5.5.1 / 5.5.0） |
| `assets/logo-dark.png` | 复用上游 logo 作为插件图标（MIT） |
| `docs/dsh-go-market*.md/json` | 原适配版保留的历史市场材料，非本 Fork 发布渠道 |

## 致意 / Acknowledgements

- 规则、7 个技能原文、配置与指令过滤钩子脚本来自上游项目 **[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)**，作者 **Dietrich Gebert** 及所有贡献者，以 **MIT License** 发布。本 Fork 未改动上游规则与技能文本。
- DSH 插件层来自 **[KratosLee-6/dsh-ponytail](https://github.com/KratosLee-6/dsh-ponytail)**，同样以 MIT License 发布；本 Fork 在其基础上只做会话模式持久化及相关命令/测试/发布调整，保留原作者与贡献者署名。
- 本项目同样以 MIT License 发布，见 [LICENSE](LICENSE)。

## English summary

A fork of [KratosLee-6/dsh-ponytail](https://github.com/KratosLee-6/dsh-ponytail) (itself adapting [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), MIT) that adds durable per-session Ponytail modes for DeepSeek Harness. Session overrides are stored by stable DSH session id in the native `ctx.storageDomain` domain `ponytail_session_modes`, so they survive restarts, plugin hot reloads, and reopening historical sessions. The adapter default is `off`; `/ponytail reset` clears a session override so it inherits the global default again, and `/ponytail status` reports the effective mode, source, global default, and the session override. `/ponytail <mode> [message]` (including `/ponytail full，你好`) saves the mode and forwards the trailing text as a normal user message; `status`, `reset`, and `default` reject trailing text explicitly. Upstream rules, all seven skills, and hook scripts are reused unchanged, with no duplicate registration or tools. Package `dsh-ponytail-phy-d` is private and distributed only via GitHub Releases (no npm publication; the original `dsh-ponytail-kratos` package is untouched). Requires DSH `^0.3.0-rc.4`. See [docs/dsh-persistence.md](docs/dsh-persistence.md) for the design and test matrix.
