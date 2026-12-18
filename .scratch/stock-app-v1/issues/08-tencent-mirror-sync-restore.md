# 08: 腾讯镜像同步与恢复

**What to build:** 本地数据变更后，把交易与期初持仓以只读镜像写入腾讯文档智能表格；删除用软删除；能从镜像分页读回并整体恢复本地。计算列只用于展示，恢复时以原始字段重算。

**Blocked by:** 07（腾讯文档 MCP 接入与字段验证）

**Status:** ready-for-agent

- [x] 新增或编辑交易后，镜像表按交易 ID upsert；期初持仓同样处理。
- [x] 删除交易或期初持仓后，镜像行标为已删除，不物理删除。
- [x] 本地到远程的记录 ID 有映射，重复同步不产生重复行。
- [x] 计算列（成交额、佣金、印花税、费用）只展示；恢复时不读取。
- [x] 恢复时分页读取全部行、过滤已删除、校验后整体替换本地。
- [x] 同步失败不影响本地使用；错误可区分 token、权限、网络、协议、工具缺失。
- [x] 文档内手改不会被导回；下一次同步覆盖，行为已在设置页说明。

## Comments

2026-12-18: 已实现（真实 token 下的同步/恢复仍需在壳内用真实文档验证）。
- 新增 `src/tencent/mirror.ts`：本地交易/期初持仓 → MCP `field_values`（金额写人民币元 `number_value`，费率写 ppm 整数权威列 + 文本百分比展示列，日期写毫秒字符串，`deleted` 写复选框；不写计算列）；远端记录读回解析只读原始字段，忽略计算列与展示费率列，过滤 `deleted=true`，按记录 ID 生成映射，校验 ID/方向/数量/ppm/指数等，股票价格超精度按标的精度四舍五入并给警告，错误映射为 `mirror-data`。
- 扩展 `src/tencent/client.ts`：`listAllRecords`（`list_fields` 解析字段 ID→标题、`list_records` 100/页分页，满页缺 `has_more` 时继续翻页并设页数上限）、`addRecords`（批量 100）、`updateRecords`、`upsertMetaRows`（按 key 更新或新增 `stock_meta` 行）。
- 新增 `src/tencent/sync.ts`：`pushMirror` 校验字段后按 `mirrorIds` 映射更新或新增记录，新增成功后立即回调持久化映射；删除只调 `update_records` 将 `deleted=true` 软删除；成功写入 `stock_meta`（`schema_version`、`last_sync_at`、`app_version`）。`fetchMirrorSnapshot` 校验字段、分页读取两张表、过滤软删除并解析。
- 存储/状态：交易与期初持仓新增/编辑、批量重算在镜像开启时标记 `syncState=pending`；删除写入持久化待软删除队列（`meta.tencentPendingDeletes`）；启用镜像时把存量记录标记 pending；同步成功后更新 `syncState=synced`、映射表、`meta.lastSyncAt` 与 `meta.lastTencentError`（错误均复用既有可区分中文分类并对 token 脱敏）。抽取 `src/domain/scheduler.ts` 通用 60 秒 debounce 调度器，Gist 与腾讯镜像共用；数据变更后 60 秒自动同步，手动「立即同步」串行等待在途任务。
- 恢复：设置页「从镜像恢复」分页读取并展示摘要/精度警告/预恢复备份，确认后在一个 IndexedDB 事务内整体替换交易与期初持仓并重建映射，保留自选、费用预设、轮询与腾讯文档配置；被软删除的行不恢复。
- 设置页腾讯文档卡片新增待同步计数、最后同步时间/最近结果/失败原因、「立即同步」「从镜像恢复」，并说明文档内手改不会导回、下次同步覆盖、删除为软删除。
- 单测新增 22 个（mirror 9 + client records 6 + sync 7），全量 236 个通过，`npm run build` 通过。
- 评审修正：修复同步完成回写 `syncState` 与启用时批量标记 pending 在 await 间可能覆盖并发本地编辑/删除的竞态（改为按 id 读取当前记录并仅更新对应索引）；`listAllRecords` 分页上限提升且满页无 `has_more` 继续读取、超上限报错而非静默截断；恢复读取失败不再写入同步错误状态；预恢复备份文案改为需手动保存；抽取重复的建/改记录流程与待删除 key 辅助函数。

