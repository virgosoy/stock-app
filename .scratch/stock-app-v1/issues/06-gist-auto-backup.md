# 06: Gist 自动备份（可选）

**What to build:** 在本地备份之外，允许用户配置一个 GitHub PAT，把同一份备份 JSON 自动推送到私有 Gist，并能从 Gist 恢复。token 只存本地，不进入导出文件或日志。

**Blocked by:** 05（本地备份导出/导入）

**Status:** ready-for-agent

- [x] 设置页可填写 PAT 与可选 Gist ID；没有 ID 时首次创建私有 Gist。
- [x] 数据变更后 debounce 60 秒自动推送；提供「立即备份」。
- [x] 显示最后成功时间与失败原因；失败不影响本地使用。
- [x] 支持从 Gist 读取并恢复，复用本地导入的校验与确认流程。
- [x] token 只存本地，不出现在导出、日志、错误提示中。
- [x] 桌面与壳内都能调用 GitHub API；壳内走桥，桌面走 fetch。

## Comments

2026-12-18: 已实现。
- 新增 `src/gist/transport.ts`：GitHub HTTP 传输抽象；桌面走 `fetch`（`cache: "no-store"`、超时），壳内走 `http_request` 桥（携带 method/headers/body/timeout）。
- 新增 `src/gist/client.ts`：`GistClient.push`（无 Gist ID 时 `POST /gists` 创建私有 Gist，文件 `stock-app-backup.json`；有 ID 时 `PATCH /gists/{id}`）与 `GistClient.fetch`（读取文件，`truncated` 时回退 `raw_url`）；401/403/404/422 等映射为中文提示；`redactToken` 将所有错误文本中的 token 替换为 `***`。
- 新增 `src/gist/auto-backup.ts`：`GistBackupScheduler` 在数据变更后 debounce 60 秒自动推送，重复变更重置计时；手动「立即备份」跳过 debounce 并串行等待在途推送；失败被吞掉不影响本地；`stop()`/禁用配置时清除待执行计时。
- 新增 `src/gist/config.ts` 与 `repos.ts` 的 `loadGistSettings`/`saveGistSettings`：配置存本地 `settings.gist`，token 不进备份 JSON（继续沿用 `buildBackupJson`）。
- `AppStore` 新增 `gistSettings`、`lastGistBackupAt`、`lastGistError`、`gistBusy`、`saveGistSettings`、`backupToGistNow`、`fetchGistBackup`；自动备份在 `emit("data")` 时触发；推送成功后回写自动创建的 Gist ID 与 `meta.lastGistBackupAt`，失败记录 sanitized 的 `meta.lastGistError`；新增 `emit("gist")` 供设置页局部刷新（不重渲染表单，避免丢失输入）。
- 设置页新增「GitHub Gist 自动备份（可选）」卡片：启用开关、PAT（password 输入）、可选 Gist ID、「保存设置」「立即备份」「从 Gist 读取并恢复」、最后成功时间与最近失败原因。
- 抽取 `src/app/ui/backup-import.ts` 的 `createImportFlow`，本地导入与 Gist 恢复共用校验（app/formatVersion/checksum）、摘要、精度警告、预恢复备份与二次确认流程。
- 单测新增 29 个（transport 6 + client 11 + scheduler 9 + gist 配置 3）；全量 170 个测试通过，`npm run build` 通过。
- 评审修正：
  - `raw_url`（截断回退）只允许 `https://gist.githubusercontent.com` 且不携带 PAT；拒绝其它主机，避免泄漏 token。
  - `restoreBackup` 同步清空内存中的 Gist 配置与备份时间（与 `replaceAllData` 清除 settings/meta 一致），避免恢复后误用旧 token。
  - 无 token 分支也持久化 `meta.lastGistError`；`markBackupDone` 通过 `backup` scope 局部刷新本地备份时间标签，Gist 恢复流程的预恢复备份也会更新。
  - 移除未使用的调度器 `now()`；`normalizeGistSettings` 移到 `domain/gist.ts`，保持存储层只依赖 domain。
