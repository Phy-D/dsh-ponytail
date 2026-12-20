# DSH Go 市场上架准备

> **历史文档，仅保留用于追溯原适配版 `KratosLee-6/dsh-ponytail` / `dsh-ponytail-kratos`。** 本 Fork `Phy-D/dsh-ponytail` 的包名是 `dsh-ponytail-phy-d`（`private: true`），只通过 GitHub Release 分发，不发布 npm、不提交 DSH Go 市场；下文及同目录扫描 JSON 中的旧包名和已发布状态均不属于本 Fork。

DSH Go 官方市场（`ccch1mneyyy/dsh-go-market`）只收录 **npm 上已发布的精确版本**。本仓库的 npm 包名是 `dsh-ponytail-kratos`（新包名，避免占用上游 `@dietrichgebert/ponytail`）。

## 当前状态

| 步骤 | 状态 |
| --- | --- |
| GitHub 公开仓库 `KratosLee-6/dsh-ponytail` | 已创建并同步 |
| 本地 `npm pack` + DSH Go 离线扫描 | 通过（无拒绝项；风险标记 medium：`shell`、`filesystem`、`not-adapted`） |
| npm 发布 | 已发布：`dsh-ponytail-kratos@5.4.0`（https://www.npmjs.com/package/dsh-ponytail-kratos） |
| DSH Go 线上预检 `check.mjs` | 通过（无拒绝项；风险标记 medium：`shell`、`filesystem`、`not-adapted`） |
| 官方市场 PR | 已合并（2026-12-19 12:26 UTC，commit `899002e`）：https://github.com/ccch1mneyyy/dsh-go-market/pull/631 |
| 线上索引 | 等待 GitHub Pages 定时发布与 CDN 同步（约 10–20 分钟），之后在 DSH Go 插件市场搜索 `dsh-ponytail-kratos` |

本地扫描报告见 [`dsh-go-market-local-scan.json`](dsh-go-market-local-scan.json)，线上扫描报告见 [`dsh-go-market-online-scan.json`](dsh-go-market-online-scan.json)；市场条目见 [`dsh-go-market-entry.json`](dsh-go-market-entry.json)。

## 发布后入库步骤

1. 登录 npm 并核对身份（使用 npm 官方 registry）：

   ```sh
   npm login --registry=https://registry.npmjs.org
   npm whoami --registry=https://registry.npmjs.org
   ```

2. 在本仓库根目录发布（无需构建脚本，包内 `files` 只含 DSH 运行所需文件）：

   ```sh
   npm publish --registry=https://registry.npmjs.org --access public --ignore-scripts
   npm view dsh-ponytail-kratos name version repository dist.integrity --json
   ```

3. 把条目从候选移到正式目录并线上预检（若使用 `dsh-go-market` 本地克隆）：

   ```sh
   cp docs/dsh-go-market-entry.json ../dsh-go-market/plugins/dsh-ponytail-kratos.json
   cd ../dsh-go-market
   node scripts/check.mjs plugins/dsh-ponytail-kratos.json
   ```

   通过后向 `ccch1mneyyy/dsh-go-market` 提一个只新增该条目的 PR；自动检查通过后会 squash 合并，约 10–20 分钟进入线上索引。

## 本地离线扫描（无需 npm 发布）

用 `npm pack --ignore-scripts` 生成 tarball 后，通过 `dsh-go-market/scripts/core.mjs` 的 `inspect(entry, { packument, tarball, advisories: {} })` 注入本地 tarball 与合成 packument，可离线执行同一套 schema / 许可 / bundle / 体积 / 静态风险检查。
