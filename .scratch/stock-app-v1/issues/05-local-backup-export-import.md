# 05: 本地备份导出/导入

**What to build:** 把全部本地数据导出为可读的 JSON（金额用元、费率用百分比），并支持从文件或粘贴内容恢复。恢复前展示摘要、要求确认、先保存当前数据；任何 token 或秘密都不进入导出文件。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 导出包含交易、期初持仓、自选、费用预设、轮询设置、格式版本与校验和。
- [x] 金额字段是元字符串，费率字段是百分比字符串；单位成本不导出；计算列不导出。
- [x] 壳内导出走系统分享面板（存储到「文件」）；桌面回退为复制 JSON。
- [x] 导入支持文件选择与粘贴；校验应用标识、格式版本、校验和。
- [x] 导入前展示摘要并要求二次确认；替换前生成一份当前数据的预恢复备份。
- [x] 价格超出标的精度时四舍五入并列出警告（最多 20 条），不阻塞恢复。
- [x] 校验和/版本不匹配时拒绝导入；导出/导入往返有单测，秘密不出现。

## Comments

2026-12-17: 已实现。
- 新增 `src/domain/sha256.ts`（同步 SHA-256，避免 WebCrypto 异步与安全上下文限制）与 `src/domain/backup.ts`：
  - `buildBackup` / `buildBackupJson` 按 spec §10.5 导出交易、期初持仓、自选、费用预设、轮询、格式版本与校验和；金额为元字符串、费率为百分比字符串；不含单位成本、计算列、`syncState`、token 或任何秘密。
  - 期初持仓总成本在非整分时保留 3 位小数（如 `12.201`），整分时为 2 位（`4072.00`），避免 milli 精度丢失。
  - `computeBackupChecksum` 对 `data` 的键排序规范化 JSON 做 SHA-256。
  - `parseBackupJson` 校验 app / formatVersion / checksum 后解析；金额兼容数字，费率复用 `parseRateToPpm`（百分比、小数、ppm）；价格按标的 `priceDecimals` 四舍五入并收集警告（最多列 20 条，`warningTotal` 计数），不阻塞恢复；拒绝重复 id、指数交易/期初持仓；给出摘要（交易数、期初持仓数、自选数、日期范围等）。
- 新增 `src/app/ui/backup-transfer.ts`：点击事件内同步构造 `File` 并在壳内优先 `navigator.share({ files })`，桌面/不支持时回退为 `clipboard.writeText` + 可全选 textarea；`readFileAsText` 走 `FileReader`。
- `src/app/pages/settings.ts` 新增「备份与恢复」卡片：导出（记录 `meta.lastBackupAt` 并显示最后备份时间）、文件选择/粘贴导入、摘要与精度警告、预恢复备份（复制/分享当前数据）、两步确认后整体替换并刷新页面。
- `src/storage/repos.ts` 新增事务化 `replaceAllData`（清空全部 stores 后写入导入数据，清掉设置/配置/镜像映射）；`src/app/store.ts` 新增 `restoreBackup`、`markBackupDone` 与 `lastBackupAt`。
- 单测新增 21 个（sha256 2 + backup 19）：导出格式与字段排除（含秘密不出现）、校验和规范化、往返一致、期初成本精度、数值/小数/ppm 兼容、版本/校验和/结构拒绝、精度警告上限 20 等；全量 141 个测试通过，`npm run build` 通过。
- 评审修正：期初成本 3 位小数保真；费率解析复用 `money.parseRateToPpm`；重复 id 与指数交易校验；确认文案明确会清除 Gist/腾讯配置与镜像映射；补充最后备份时间显示与记录。
