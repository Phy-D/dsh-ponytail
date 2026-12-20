# Changelog

本文件记录 Phy-D/dsh-ponytail（`dsh-ponytail-phy-d`）相对原 DSH 适配版 `KratosLee-6/dsh-ponytail` / `dsh-ponytail-kratos` 的变更。Ponytail 上游规则与七个专项 Skill 的版本跟随 `README.upstream.md` 所记录的上游快照，本 Fork 未改动其内容。

## 5.5.0 — 2026-12-20

### 新增

- 会话级 Ponytail 模式持久化：通过 DSH 原生 `ctx.storageDomain`（域 `ponytail_session_modes`，`per-record` 表 `sessions`，记录 `{ mode }`，键为稳定 DSH `session.id`）保存 `lite/full/ultra/off` 独立设置；DSH 重启、插件热重载、重新打开历史会话后自动恢复，不影响其他会话。
- `/ponytail reset`：删除当前会话独立设置，使其重新继承全局默认模式。
- `/ponytail status` 输出当前有效模式及其来源（继承/独立）、全局默认模式、独立设置值（`none` / 具体模式 / `unavailable`）。
- 会话记录清理：插件加载/热重载时按 DSH `sessionPersistence.list()` 与 live sessions 核对，删除已不存在会话的残留记录；注册表不可读时跳过。
- 存储容错：单个损坏记录由 DSH 存储域 `backup-and-skip` 备份移走后跳过；写入/删除失败返回明确错误且不改变有效模式；整个存储域不可用时不崩溃，降级为默认模式并在状态中标记 `unavailable`。

### 变更

- DSH 适配层未配置时的默认模式从 `full` 改为 `off`。全局默认仍按 `config.defaultMode` > `PONYTAIL_DEFAULT_MODE` > 上游 `config.json` > `off` 解析；上游 `hooks/ponytail-config.js` 未改动（其自身默认仍为 `full`）。
- 自然语言关闭（整条消息为 `stop ponytail` / `normal mode`）现在保存为该会话的显式 `off` 覆盖，并通过短暂 pending 覆盖保证下一步提示词立即撤下。
- 包名由 `dsh-ponytail-kratos` 改为 `dsh-ponytail-phy-d`，设置 `private: true`，仓库/主页/bugs 指向 `Phy-D/dsh-ponytail`，补 `contributors` 保留 KratosLee-6 署名，继续保留 Dietrich Gebert 作者署名与 MIT License。
- 新增运行时依赖 `zod` 与 peer `@deepseek-ai/dsh-storage-domain`（仅测试用 devDependency，DSH 自带宿主包）。
- `.github/workflows/test.yml` 在跑测试前执行 `npm ci`。
- `.github/workflows/publish.yml` 的 npm 发布 job 仅允许原仓库 `KratosLee-6/dsh-ponytail` 运行；本 Fork 不打标签触发 npm 发布，只创建 GitHub Release。
- 全部版本清单（根 `package.json` 及 6 个其他 host 清单）同步升至 `5.5.0`。

### 保持

- 上游规则、7 个 Skill 原文、`hooks/ponytail-config.js`、`hooks/ponytail-instructions.js` 未修改；仍由插件复用上游过滤与配置写入。
- 仍只注册 1 个系统提示词小节、1 个 `/ponytail` 命令、7 个 runtime skills；不新增 Tool、UI 或重复技能。`off` 时提示词为空，`full` 等模式文本与上游过滤结果一致。

### 测试

- 更新 `tests/dsh.test.js`，新增 `tests/dsh-persistence.test.js`、`tests/dsh-helpers.js`，覆盖默认 off、A/B/C 会话隔离、热重载/重启恢复、默认变更、reset 与显式 off、并发写入、写入/删除/自然语言取消失败、单条损坏记录、会话删除清理、无重复注册与提示词文本一致性。
- 新增 `docs/dsh-persistence.md` 记录实现细节与验收矩阵。
- 已在 DSH Desktop 0.3.0-rc.4 上通过 CUA 控制 GUI 新建真实会话 A/B/C，并完成真实进程重启（Electron 主进程 + Host，旧 PID 5756/42780 → 新 PID 48644/34976）验收：重启后 A=full、B=ultra、C=继承 off，新会话 D 仍为 off；修改全局默认 lite 后 A/B 保持各自覆盖、C 继承 lite；reset 与显式 off 均符合预期。验收后已恢复默认 `off` 并清除测试覆盖记录；详见 `docs/dsh-persistence.md` §6。

## 上游基线

- 5.4.0：`KratosLee-6/dsh-ponytail` 原适配版（npm `dsh-ponytail-kratos@5.4.0`；上游 Ponytail 5.4.0）。
