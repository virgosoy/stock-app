# 07: 腾讯文档 MCP 接入与字段验证

**What to build:** 在设置页配置腾讯文档 HTTP MCP 的 token、文件与表；用网页侧 MCP 客户端完成连接、工具发现、三张表的发现或创建，并用一行探针验证人民币金额和 ppm 费率的写入/读回一致。失败时有可区分的中文错误。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 壳内「测试连接」成功，能列出智能表格相关工具。
- [x] 能发现或创建 `stock_trades`、`stock_openings`、`stock_meta` 三张表。
- [x] 探针写入 price `4.067`、min_commission `5.00`、commission_ppm `250`，读回值一致。
- [x] 金额列使用原生人民币（CNY）；费率权威列是 ppm 数字，展示列是文本百分比；不使用原生百分比字段。
- [x] 401/400006、400007、超时、工具缺失、CORS/桌面环境分别给出可区分的中文提示。
- [x] token 只存本地，不出现在日志、导出或页面源码中。
- [ ] 记录一次性验证结果（字段类型、小数位、读回值）到规格或 README 附近。

## Comments

2026-12-18: 已实现（真实 token 一次性验证待壳内执行）。
- vendor pwa-plus `web/mcp/mcp-client.mjs`（commit `cb22191`）到 `src/tencent/mcp-client.mjs` + 类型声明 `mcp-client.d.mts`。
- 新增 `src/tencent/transport.ts`：壳内接 `http_request` 桥（响应头兼容对象/数组形态，超时带缓冲并对 token 脱敏），桌面无桥时直接给出 CORS/桌面错误。
- 新增 `src/tencent/errors.ts`：`TencentMcpError` 分类 `auth`（401/400006）、`vip`（400007）、`timeout`、`sse`（SSE 未关闭无响应）、`tools-missing`、`desktop`（CORS/桌面）、`protocol`、`network`、`http`、`tool`、`schema`、`probe-mismatch`、`manual-fields`；所有错误统一 `redactSecret`。
- 新增 `src/tencent/schema.ts`：三张表字段定义、字段类型/属性归一化（兼容 snake_case 与 camelCase）、字段校验、`field_values` oneof 写入与读回解析、探针值与按精度比对；金额为原生人民币（`price` 3 位、其余 2 位，`currencyType=1`），费率为 ppm 数字权威列 + 文本百分比展示列，不使用原生百分比。
- 新增 `src/tencent/client.ts`：`TencentDocsClient` 提供 `testConnection`（列出智能表格工具）、`listTables` / `addTable` / `listFields` / `validateFields`（`list_fields` 校验列结构，运行时不在线建列）、`ensureTables`（发现或创建三张表并校验字段）、`probe`（写入 `price 4.067`、`min_commission 5.00`、`commission_ppm 250` 一行，按 `record_id` 读回比对，再用 `update_records` 将 `deleted = true` 软删除；不物理删除；若缺 `update_records` 则保留探针行并提示）。
- 配置存本地 `settings.tencent`（`src/domain/tencent.ts` + `repos.ts`），沿用备份 JSON 不含 token 的既有约束；`AppStore` 新增 `tencentSettings`、`saveTencentSettings`、`testTencentConnection`、`discoverTencentTables`、`validateTencentFields`、`runTencentProbe`，恢复备份时同步清空。设置页新增「腾讯文档智能表格镜像（HTTP MCP）」卡片：token（password）、fileId、三个表 ID、保存、测试连接、发现/创建三张表、校验字段、探针验证及结果/错误展示。
- 验证记录见 `docs/tencent-mcp-verification.md`（README 已链接）；自动化契约测试 43 项覆盖连接/工具发现/错误分类/建表建列与手工回退/分页/探针写入读回清理/字段校验，全量 213 项通过，`npm run build` 通过。
- 评审修正：
  - 评审指出 spec §10.3 规定建列只在开发期一次性验证、不进入运行时；已移除运行时 `add_fields` 调用与 `propertyCurrency` 发送，`ensureTables` 只发现/创建三张表并用 `list_fields` 校验列结构，设置页明确提示在腾讯文档 UI 手工建列后点「校验字段」。
  - 探针清理改为只用软删除（`update_records` 将 `deleted` 置为 `true`），不再物理删除；缺少 `update_records` 时保留探针行并提示。
  - 工具结果中的「未找到/未注册工具」映射为 `tools-missing`；`commission_ppm` 读回要求严格整数（`250.4` 判为不一致）。
  - 合并重复的 `asRecord`/`numericValue` 辅助函数，移除重复的错误展示函数与不可达分支。
- 未完成：本环境未持有真实 token，最后一项「真实 token 一次性验证」需在壳内设置页执行探针后，将字段类型、小数位与读回值填入 `docs/tencent-mcp-verification.md` 的待填表格。
