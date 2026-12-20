# 会话模式持久化：设计与验收

本文对应 `dsh-ponytail-phy-d@5.5.0`（Phy-D/dsh-ponytail）。目标是在不扩展无关功能、不改动 Ponytail 上游规则与技能的前提下，解决原 DSH 适配版用 `WeakMap` 保存会话模式导致 DSH 重启后丢失的问题。

## 1. 需求拆解

| 需求 | 实现 |
| --- | --- |
| 优先使用 DSH 原生持久化 | `ctx.storageDomain.open()`；域 `ponytail_session_modes` 由 `defineDomain` + zod schema 声明，走 DSH `storage-domain` / `storage-json` 的原生 KV 域 |
| 绑定稳定唯一会话 ID | 表键为 `session.id`（DSH 的 `SessionId`，重启/重开/热重载保持不变） |
| 默认与会话独立 | 全局默认仍由上游共享配置文件 / 环境变量 / 行配置解析；会话覆盖单独存于存储域 |
| 新会话默认 off | 适配层未配置时回退 `off`（上游 `hooks/ponytail-config.js` 未改） |
| 命令级持久化 | `/ponytail lite|full|ultra|off` → `table.put(session.id, { mode })`，等待 DSH 写链 resolve 后才返回成功 |
| 重启/热重载/重开恢复 | 每次插件加载 `open(domain)` 即从后端读回全部记录到内存表；`table.get(id)` 同步读取 |
| `/ponytail reset` | `table.delete(session.id)`；记录不存在时也返回成功并说明已继承默认 |
| 区分显式 Off 与继承 | 显式 `off` 是记录 `{ "mode": "off" }`；未设置/已 reset 是「没有记录」，有效值取默认 |
| `status` 信息完整 | 当前有效模式 + `(session override)` / `(inherited)` + `default <mode>` + `session override: <mode|none|unavailable>` |
| 会话删除残留 | 插件加载/热重载时，以 `sessionPersistence.list()` 的 `header.id` 加上 live `sessions.list()` 的 `id` 为「存在集合」，对存储域中不在集合内的键执行 `deleteMany`；任一来源不可读时跳过清理 |
| 存储异常 | 单条损坏记录 `invalidRecords: 'backup-and-skip'`；写入/删除失败返回 `kind: 'error'` 且不修改有效模式；域整体打不开时插件仍加载，状态显示 `unavailable` |
| 并发写入 | 依赖 DSH 存储域每域单写链：`put/delete` 按调用顺序排队，后端持久化后才更新内存并 resolve；插件不维护第二份可分歧的写缓存 |
| 不增加固定开销 | 不新增 Tool/Skill/UI；仍为 1 个提示词小节、1 个命令、7 个 runtime skills；`off` 时小节文本 `''` |

## 2. 数据模型

`dsh/index.mjs` 中声明：

```js
export const sessionModeDomainSpec = defineDomain({
  name: 'ponytail_session_modes',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: {
    sessions: domainTable(z.object({ mode: z.enum(['off', 'lite', 'full', 'ultra']) })),
  },
})
```

- 域版本：1；表：`sessions`；每条记录：`{ "mode": "off" | "lite" | "full" | "ultra" }`。
- `per-record`：每个会话一个文档，只改写/删除该会话的文件；在 DSH Desktop 默认 `storage-json` 配置下是 `%USERPROFILE%\.dsh\storages\ponytail_session_modes\sessions\<sessionId>.json`（非 Windows 为对应 DSH home 路径）。具体根目录与后端由 DSH 存储配置决定。
- `backup-and-skip`：仅对单条坏记录生效；DSH 后端会把坏文档移走并记录日志，然后继续打开域。若整个域介质无法打开（例如后端错误、版本不兼容），进入降级路径。
- 会话 ID 为 DSH 生成的 UUID 等安全键（`[A-Za-z0-9_-]+`）；`per-record` 后端的键限制满足该形态。

## 3. 默认模式解析

```
pinned config.defaultMode
  ?? PONYTAIL_DEFAULT_MODE（仅接受 off/lite/full/ultra）
  ?? 上游 config.json.defaultMode
  ?? 'off'（本适配层内置默认）
```

- 上游 `getDefaultMode()` 的第三级回退是 `full`。为满足「DSH 新会话默认关闭」且不改上游文件，适配层只复用上游的 `normalizeMode` 与 `getConfigPath`，自行实现 `readGlobalDefault()`，把最终回退改为 `off`。
- `/ponytail default <mode>` 继续调用上游 `writeDefaultMode()` 原子写入上游共享配置文件；不改会话记录。若行配置 `defaultMode` 固定了默认，则写入成功但有效默认仍被 pinned 覆盖，沿用原提示。
- 仓库本地实装时另执行 `/ponytail default off`，把全局默认显式持久化为 `off` 写入上游配置文件。

## 4. 运行时行为

### 4.1 读取

- `apply()` 是异步的：先 `await storageDomain.open(spec)` 并 `await pruneStaleOverrides(...)`，再注册提示词小节/命令/技能。因此首个提示词不会在覆盖记录尚未载入时组装。
- `modeOf(session) = overrideOf(session) ?? globalDefault()`；`overrideOf` 先看自然语言关闭的短生命周期 pending 覆盖，再同步读 `table.get(session.id)?.mode`。
- 提示词小节文本：`mode === 'off' ? '' : getPonytailInstructions(mode)`；不添加任何额外说明文本。

### 4.2 写入

- 命令写入：`await table.put(id, { mode })` → 成功后返回 `Ponytail mode set to <mode>.`；失败返回 `Failed to save ponytail mode: <reason>`，内存表与磁盘均未改变（DSH 写链保证后端失败时不更新内存）。
- `reset`：`await table.delete(id)`；成功清除 pending 覆盖并返回：
  - 实际删除：`Ponytail session override cleared; current mode <default> (inherited from default).`
  - 本来无记录：`Ponytail has no session override to clear; current mode <default> (inherited from default).`
- 自然语言关闭：`session/event` 的 `user/message` 且 `source.kind === 'user'`，整条文本经上游 `isDeactivationCommand` 判定。命中且当前不是 `off` 时同步设置 pending `{mode:'off'}`，使下一步提示词立即撤下；随后异步 `table.put(id,{mode:'off'})`，成功/失败后按 token 清理 pending；成功后即为显式 `off` 记录，重启仍保持关闭。
- 并发：同一域的所有 `put/delete` 在 DSH `DomainImpl.enqueue` 单写链上按发起顺序执行；例如连续 `full → ultra → lite → full` 最终落盘与内存均为 `full`；`set ultra` 后紧接 `reset` 最终为无记录并继承默认。

### 4.3 状态文本

| 情形 | 文本 |
| --- | --- |
| 默认 off、新会话 | `Ponytail: current off (inherited) • default off • session override: none` |
| A 设 full、默认 off | `Ponytail: current full (session override) • default off • session override: full` |
| 默认改 lite、A 仍 full | `Ponytail: current full (session override) • default lite • session override: full` |
| B 设 ultra、默认 lite | `Ponytail: current ultra (session override) • default lite • session override: ultra` |
| D 显式 off、默认 lite | `Ponytail: current off (session override) • default lite • session override: off` |
| A reset 后默认 lite | `Ponytail: current lite (inherited) • default lite • session override: none` |
| 存储域不可用 | `Ponytail: current off (inherited) • default off • session override: unavailable` |

### 4.4 清理与异常

- 加载时清理：`pruneStaleOverrides` 读取 `table.keys()`；无记录直接返回。读取 `sessionPersistence.list()` 得到持久化的会话 ID，再合并 live `sessions.list()` 的 ID。仅删除不在集合中的键。`sessionPersistence` 不存在时跳过；`list()` 抛错时记录 warning 并跳过；`deleteMany` 抛错时记录 warning，不阻止插件加载。这样热重载不会误删「刚创建但还没有 flush 到会话日志」的活跃会话记录。
- 单条损坏：由 `DomainFacility.open` 调 `backupRecord` 后跳过，其他会话继续恢复；测试断言备份中包含坏记录原值。
- 域整体打开失败：`storageError` 记录错误，`table = undefined`；提示词小节、命令、技能仍注册。`modeOf` 回退默认；状态显示 `unavailable`；设置/重置返回错误文本；自然语言关闭记录 warning 且不改模式。
- 写入/删除失败：错误文本回传；不设置终态 `storageError`（表仍可读）；有效模式保持旧值。自然语言关闭失败时 pending 清除，有效模式回滚到持久化的旧值。
- `unknown-state` 之类的域隔离错误：后续 `table.get` 抛错时仅记录一次 warning，回退默认；命令仍返回错误，不崩溃。

## 5. 自动化测试矩阵

运行：`npm ci --no-audit --no-fund && node --test tests/dsh.test.js tests/dsh-persistence.test.js`（2026-12-20 本地：15/15 通过）。

测试使用真实的 `@deepseek-ai/dsh-storage-domain` `DomainFacility`（来自 npm 的 0.3.0-rc.4，与 DSH 0.3.0-rc.4 同版本）配合内存 `KvFacet` 模拟持久化后端。热重载用同一 `DomainFacility` 实例关闭旧插件后再 `open`；重启用同一持久化数据上的全新 `DomainFacility` 实例；两者都走同一份插件 `apply()`、同一套域声明与真实域层校验/写链。

| 验收点 | 测试（文件 :: 名称） | 断言摘要 | 结果 |
| --- | --- | --- | --- |
| 1. 默认 off，新会话关闭 | `dsh.test.js :: new sessions default to off...`；`dsh-persistence.test.js :: sessions A=full, B=ultra, C=default...`；`config validation...` | 未设置会话小节文本 `''`；状态 `current off (inherited) • default off • session override: none`；存储为空 | 通过 |
| 2. A=Full、B=Ultra、C=Off 互不影响 | `dsh-persistence.test.js :: sessions A=full...`；`concurrent writes...` | 存储记录仅 `session-a/full`、`session-b/ultra`；A/B/C 各自提示词分别为 full/ultra/空；并发写不同会话互不串写 | 通过 |
| 3. DSH 重启或热重载后恢复，新会话仍 Off | `dsh-persistence.test.js :: sessions A=full...`；`hot reload leaves one...` | 同 Facility 热重载、全新 Facility 模拟重启后 A full、B ultra、C/新 E off；重启后新会话 E 仍 off；仍只有 1 个 section/command/7 skills/1 个 session listener | 通过 |
| 4. 修改全局默认只影响未单独设置会话 | `dsh-persistence.test.js :: default changes keep explicit...` | 默认 lite 后 A full、B ultra、D 显式 off 不变，C/E 继承 lite；重启后仍如此；A reset 后继承默认；默认再改 ultra 时 A/C/E 全 ultra，B 仍 ultra（覆盖值相同），D 仍显式 off | 通过 |
| 5. `/ponytail reset` 清除独立设置 | `dsh.test.js :: /ponytail reset and explicit off...`；`dsh-persistence.test.js :: reset clears only...` | reset 后记录删除、有效模式回到默认、状态 `inherited`/`none`；重复 reset 幂等提示；显式 off 的 D 需 reset 才继承，不被默认变更改变 | 通过 |
| 6. 无重复注册/注入、无额外固定 token | `dsh-persistence.test.js :: hot reload leaves one...`；`dsh.test.js :: loads all seven...` | 热重载后 section=1、command=1、skills=7、session/event listener=1；A full 文本严格等于 `getPonytailInstructions('full')` 且仅含一次 `PONYTAIL MODE ACTIVE`；新会话 off 文本为空 | 通过 |
| 7. 原有功能与测试 | `npm test`；`tests/dsh.test.js` 全量 | 七个技能、上游 frontmatter/invocation 保留；Full/Lite/Ultra/Off 切换、命令语法、默认持久化、配置校验、自然语言关闭、降级状态全部通过 | 见 §6 本地结果 |

### 其他专项断言

- `storage write, delete, and deactivation failures...`：`put` 失败保持 full 并回传 `disk full`；`delete` 失败保持记录并回传 `delete denied`；自然语言关闭写入失败时先立即 `''`，随后回滚为 full 并记录 warning。
- `a single invalid stored record...`：预置 `{mode:'bogus'}` 的 B 被备份为 `backups[0] = {key:'session-bad', value:{mode:'bogus'}}`，A full、C ultra 正常恢复，B 继承默认 off。
- `records for deleted sessions...`：持久化清单 A/C + live D，加载后 B 记录被删除，A/C/D 保留；`sessionPersistence.list()` 抛错时记录均保留并输出 warning。
- `status reports unavailable persistence...`：`storageDomain.open()` 抛 `simulated corrupt storage` 时 `apply()` 不抛错，状态 `unavailable`，写入命令返回 error，日志包含 `session mode storage unavailable`，提示词仍默认关闭。

## 6. 全量测试与本地实装

- 全量测试命令：`npm test`（根测试 + `pi-extension`）。
- 本地基线（改动前，Windows 11、Node v26.13.0）：399 项中 387 pass / 2 fail / 10 skipped；两个失败均为上游环境依赖（`tests/correctness.test.js` 的 pandas 检查、`tests/hooks.test.js` 的 POSIX shell 相关子项），与本改动无关。改动后结果见交付报告与 Release 说明。
- 改动后全量结果（Windows 11、Node v26.13.0）：412 项中 **399 pass / 3 fail / 10 skipped**。3 个失败均为与本改动无关的既有/环境项：`tests/correctness.test.js`（缺 pandas）、`tests/hooks.test.js`（Windows 上 `nudge must point at the config-dir copy, not the plugin cache (#1032)`，改动前基线同样失败）、`tests/band-ledger.test.js` 的并发 writer 在 Windows 清理临时目录时偶发 `EPERM`（改动前基线曾通过，单独重跑仍受本机临时目录锁影响）。其余全部通过，包括 `tests/hermes-plugin.test.js`（版本清单已同步到 5.5.0 后）。
- 本地 DSH 实装：Desktop 0.3.0-rc.4，profile `desktop`；2026-12-20 通过 DSH 原生 `plugin_manager install_bundle` 安装 `github:Phy-D/dsh-ponytail#887ea2ab091c794ee09f326817985ab299ef2a43`，返回 `application: "applied"`、`version: "5.5.0"`、`warnings: []`，**未重启 DSH**。随后 `list_bundles` 显示 `dsh-ponytail-phy-d` 已安装、`enabled: true`、`availability: "profile"`，唯一插件行为 `include:ponytail`（无原适配版或上游 Ponytail 重复项）；当前会话可用技能目录热新增了 `ponytail-audit/debt/gain/help/review`（`ponytail` 与用户专用的 `ponytail-task-to-pr` 按设计不暴露给模型），证明插件已热重载并注册技能。
- 全局默认已通过上游 `writeDefaultMode('off')`（即 `/ponytail default off` 的同一实现）持久化到 `%APPDATA%\ponytail\config.json`：`{"defaultMode":"off"}`。
- 本轮未重启 DSH 进程，也没有在 GUI 输入框手工执行 `/ponytail`（Web GUI 需要登录令牌）；真实进程重启与跨会话恢复的自动化依据是：与 DSH 同版本的 `dsh-storage-domain` 域层 + 模拟重启/热重载测试，以及插件热重载已实际生效。真实进程重启验收待用户同意后再做，不在本次声称已完成的范围。
