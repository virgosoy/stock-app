# 腾讯文档 MCP 接入与字段验证记录

日期：2026-12-18
工单：`.scratch/stock-app-v1/issues/07-tencent-docs-mcp-setup.md`
相关：`.scratch/stock-app-v1/spec.md` §10.3、`docs/research/market-data-endpoints.md` §5、`src/tencent/`

## 接入约定

- 端点：`https://docs.qq.com/openapi/mcp`（Streamable HTTP）。
- 客户端：固定 vendor pwa-plus `web/mcp/mcp-client.mjs`（commit `cb22191`，2026-12-17）到 `src/tencent/mcp-client.mjs`；壳内 transport 走 `http_request` 桥，桌面浏览器明确返回 CORS/桌面提示。
- 认证头：`Authorization: <token>`；token 仅存本地 IndexedDB `settings.tencent`，不进入备份 JSON、日志、错误提示或页面源码（所有错误文本经 `redactSecret` 处理）。
- 发现/创建流程：`smartsheet.list_tables` → 缺失的 `stock_trades` / `stock_openings` / `stock_meta` 用 `smartsheet.add_table` 创建（`properties.sheet_id` 与 `properties.title` 均为表名）→ `smartsheet.list_fields` 校验列结构与属性；列由用户在腾讯文档 UI 手工创建（按下方字段方案），App 运行时只读校验、不调用 `add_fields`。
- 建列验证（开发期一次性）：`smartsheet.add_fields` 是否接受 `propertyCurrency: { currencyType: 1, decimalPlaces }` 需用真实 token 验证一次；无论结果如何，App 运行时只通过 `list_fields` 校验后写记录，不自动建列。
- 计算列（`amount` / `commission` / `stamp_duty` / `fee`）只展示，不写入、不用于恢复。

## 字段方案（写入与读回契约）

字段标题使用英文 snake_case；记录值使用 MCP `field_values` oneof 结构（`text_value` / `number_value` / `string_value` / `bool_value`）。

| 表 | 列 | 类型 | 属性 | 写入键与值 |
|---|---|---|---|---|
| `stock_trades` | `price` | `currency` | 人民币 CNY，3 位小数 | `number_value`（元） |
| `stock_trades` | `min_commission` | `currency` | 人民币 CNY，2 位小数 | `number_value`（元） |
| `stock_trades` | `amount` / `commission` / `stamp_duty` / `fee` | `currency`（计算列） | 人民币 CNY，2 位小数 | 只展示，不写 |
| `stock_trades` | `commission_ppm` / `stamp_duty_ppm` | `number` | 整数 ppm（权威列） | `number_value`（如 `250`） |
| `stock_trades` | `commission_rate` / `stamp_duty_rate` | `text` | 展示列 | `text_value`（如 `0.025%`） |
| `stock_trades` | `traded_at` / `created_at` / `updated_at` | `dateTime` | — | `string_value`（毫秒时间戳字符串） |
| `stock_trades` | `deleted` | `checkbox` | — | `bool_value` |
| `stock_openings` | `cost` | `currency` | 人民币 CNY，2 位小数 | `number_value`（元） |
| `stock_openings` | `effective_at` / `created_at` / `updated_at` | `dateTime` | — | `string_value`（毫秒时间戳字符串） |
| `stock_meta` | `key` / `value` | `text` | — | `text_value` |

不使用原生百分比字段。

## 探针验证

设置页「探针验证」向 `stock_trades` 写入一行（`trade_id = __stock_app_probe__`），用 `smartsheet.list_records` 按 `record_id` 读回并逐项比较，随后用 `smartsheet.update_records` 将 `deleted` 置为 `true` 做软删除（不物理删除；若 `update_records` 工具缺失则保留探针行并提示）。

| 列 | 写入值 | 比较精度 | 契约测试结果 |
|---|---|---|---|
| `price` | `4.067` | 3 位小数（`number_value: 4.067`） | 读回 `4.067`，一致 |
| `min_commission` | `5.00` | 2 位小数（`number_value: 5`，JSON 无尾零） | 读回 `5`，按 2 位小数比较一致 |
| `commission_ppm` | `250` | 整数（`number_value: 250`） | 读回 `250`，一致 |

自动化契约测试（`src/tencent/client.test.ts`）用模拟腾讯文档 MCP 服务验证了上述写入/读回/清理流程、字段类型与小数位校验，以及错误分类。

### 真实 token 一次性验证记录（待壳内执行）

本仓库的自动化环境未持有真实 token，以下项目需在 iOS 壳内用真实 token 于设置页执行后填写：

- [ ] 代际与协议版本：`________`
- [ ] `tools/list` 智能表格工具名：`________`
- [ ] `add_fields` 是否接受 `propertyCurrency`：`是 / 否（改为 UI 手工建列）`
- [ ] `list_fields` 返回的 `price` / `min_commission` / `commission_ppm` 字段类型、币种与小数位：`________`
- [ ] 探针写入 `/ 读回`：`price 4.067 / ____`、`min_commission 5.00 / ____`、`commission_ppm 250 / ____`
- [ ] 探针清理结果：`已软删除（deleted = true） / 保留`

## 可区分错误

| 场景 | 提示（kind） |
|---|---|
| 401 / JSON-RPC 400006 / `invalid_token` | `腾讯文档认证失败（401/400006）：MCP token 无效或已过期，请重新获取`（`auth`） |
| 400007 | `腾讯文档权限不足（400007）：需要腾讯文档超级会员`（`vip`） |
| 请求超时 | `腾讯文档请求超时，请检查网络后重试`（`timeout`） |
| SSE 流未关闭（无响应） | `腾讯文档 SSE 响应未关闭（壳桥为缓冲式读取）：未收到完整响应，请重试`（`sse`） |
| 工具缺失（tools/list 无所需工具或工具返回未找到） | `腾讯文档 MCP 缺少所需工具：…`（`tools-missing`） |
| 桌面浏览器 / CORS | `桌面环境无法连接腾讯文档 MCP（CORS 限制）：请在 iOS 壳内使用；本地记录、导出与 Gist 备份不受影响`（`desktop`） |
| 字段不符合要求 | `腾讯文档表字段不符合要求：…`（`schema`） |
| 探针读回不一致 | `探针读回不一致：…`（`probe-mismatch`） |
