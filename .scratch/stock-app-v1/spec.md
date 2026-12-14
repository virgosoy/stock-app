# stock-app v1 规格

状态：已确认（2026-12-14；M1 已完成）
日期：2026-12-13
领域语言：`../../GLOSSARY.md`
决策：`../../docs/adr/0001-opening-position-snapshot-anchor.md`、`../../docs/adr/0002-local-source-of-truth-one-way-sheet-mirror.md`
接口事实：`../../docs/research/market-data-endpoints.md`（行情编码/限流、代码表、腾讯文档 MCP；本文只保留选型与行为）

## 1. 目标与范围

个人自用的 A 股交易记录与行情网页。无服务器，托管在 GitHub Pages，运行于自签名 iOS 壳（WKWebView，iPhone 14 / iOS 16.1.1），桌面浏览器用于开发与降级使用。

### v1 包含

- 交易流水录入、编辑、删除；持仓 / 成本 / 盈亏派生。
- 期初持仓（快照锚点）与历史补录。
- A 股股票、ETF、指数的行情查看；11–30 只，默认 5 秒轮询，最低 3 秒，可关闭。
- 本地搜索（静态代码表）+ 在线 suggest 兜底。
- 本地 IndexedDB 存储；手动导出/导入 JSON。
- 腾讯文档智能表格单向镜像（HTTP MCP，经桥）。
- GitHub Gist 自动备份（可选）。
- 交易理由 / 标签字段。
- 费用参数与费用预设。

### v1 不包含

- 港股 / 美股、多币种。
- 北交所、可转债、LOF、REITs（v1 只收沪深股票 + ETF + 指数）。
- 分红、送股、银证转账。
- 卖出数量校验（允许持仓为负并显示警告）。
- 导入合并（v1 整体替换）。
- 腾讯文档镜像的双向同步或在文档内手改后导回。
- PWA manifest / Service Worker。
- 节假日日历（靠行情时间戳判断是否仍在更新）。
- 分时图 / K 线（腾讯 `ifzq` 分时接口已在调研中确认可用，留作后续）。

## 2. 运行环境与约束

- 目标宿主：iOS 16.1.1 WKWebView 壳，域名 `virgosoy.github.io`，路径 `/stock-app/`。
- 壳提供 `window.webkit.messageHandlers.native.postMessage({action, payload})`，返回 Promise。
- 行情数据通过 `http_request`（壳内）或 `fetch`（桌面）获取；必须做特性检测。
- 壳已实现按响应 `Content-Type` charset 解码（GB18030/GBK；pwa-plus 工单 05 真机验收中）。若实际不可用，行情自动降级为东财源并在界面标注。
- 桌面浏览器：东财、腾讯 `qt.gtimg.cn` 可用；新浪受 CORS + Referer 限制，仅壳内可用。
- 壳的「存储与清理」可能清空全部网站数据；必须有备份。
- 不加载任何第三方不可信脚本。

## 3. 领域模型与数据

### 3.1 标的 (Instrument)

- ID：`<market><code>`，小写市场前缀 + 6 位代码，例如 `sh600519`、`sz000001`、`sh000001`。
- `kind`：`stock` | `etf` | `index`。
- 指数只用于行情/自选，不能记交易、不能设期初持仓。
- ETF 按股票规则记交易；价格精度按标的 `priceDecimals`（股票 2 位、ETF 3 位、指数 2 位）。

静态代码表记录：

```json
{
  "id": "sh600519",
  "market": "sh",
  "code": "600519",
  "kind": "stock",
  "name": "贵州茅台",
  "pinyin": "gzmt",
  "secid": "1.600519",
  "priceDecimals": 2
}
```

- 代码表随页面发布：`public/data/instruments.json`，按需加载。
- 生成脚本：`scripts/build-instruments.mjs`，主源为新浪 Market Center：`hs_a`（沪深 A 股，过滤 `sh`/`sz`）与 `etf_hq_fund`（ETF，已排除 LOF/REIT；含 51/52/53/55/56/58、15 等前缀）；用 guidebee `china-stock-data` 补充新浪遗漏的停牌 A 股；加固定指数清单（上证指数、深证成指、创业板指、沪深300、上证50、科创50、中证500）。归一化、去重、排序后写出。手动运行、产物提交；CI 不依赖网络。当前产物 7,002 条（5,249 股票 + 1,746 ETF + 7 指数）。
- `priceDecimals`：`stock=2`、`etf=3`、`index=2`；录入校验、行情显示、涨跌额都用它。
- 校验：数量 > 4000；`id` 唯一；`secid` 与市场一致；`priceDecimals` ∈ {2, 3}。

### 3.2 交易 (Trade)

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string (UUID) | 主键 |
| `instrumentId` | string | 标的 ID |
| `side` | `"buy" \| "sell"` | 方向 |
| `tradedAt` | number | epoch 毫秒 |
| `priceMilli` | number | 价格，单位 0.001 CNY（milliCNY） |
| `quantity` | number | 股数（整数） |
| `minCommissionCent` | number | 最低佣金，单位分 |
| `commissionPpm` | number | 佣金比例，单位 ppm（万 2.5 = 250） |
| `stampDutyPpm` | number | 印花税比例，单位 ppm（万 5 = 500） |
| `account` | string? | 可选账户 |
| `rationale` | string? | 交易理由 / 预期 |
| `tags` | string[] | 自由标签 |
| `note` | string? | 备注 |
| `createdAt` | number | epoch 毫秒 |
| `updatedAt` | number | epoch 毫秒 |
| `syncState` | `"local" \| "pending" \| "synced"` | 镜像同步状态（本地元数据） |

- 金额一律用整数 `milliCNY`（1 CNY = 1,000）：`priceMilli`、`amountMilli`、`costMilli`、`feeMilli`；费率 `ppm`（1 ppm = 0.0001%）；最低佣金 `cent`。
- 外部表示（备份 JSON、腾讯文档）一律用**元**：金额为十进制字符串（如 `"4072.00"`），费率为百分比字符串（如 `"0.025%"`）；内部仍用 milli/ppm，只在这些边界转换。
- 时间一律存 epoch 毫秒，显示时用 Asia/Shanghai。
- 过户费并入佣金比例；不单独记录。

### 3.3 期初持仓 (Opening Position)

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string (UUID) | 主键 |
| `instrumentId` | string | 标的 ID；每个标的 v1 最多一条 |
| `effectiveAt` | number | 生效时间，epoch 毫秒 |
| `quantity` | number | 快照数量 |
| `costMilli` | number | 期初持仓的总成本，单位 0.001 CNY |
| `note` | string? | 备注 |
| `createdAt` / `updatedAt` | number | epoch 毫秒 |
| `syncState` | string | 同交易 |

- 期初持仓保存**总成本**与数量，不保存单位成本；单位成本 = `costMilli / quantity`，按需计算、显示 3 位小数。
- 录入时可输入单位成本（最多 3 位小数）或总成本；输入单位成本时 `costMilli = unitCostMilli * quantity`。
- 期初持仓不是交易，不参与盈亏/胜率统计。
- 生效时间可编辑；编辑后按新窗口重算。
- 删除期初持仓后，该标的的全部交易参与计算。

### 3.4 自选 (Watchlist)

| 字段 | 类型 |
|---|---|
| `instrumentId` | string（主键） |
| `addedAt` | number |
| `sortOrder` | number |

### 3.5 设置

- `feePresets`: `{ id, name, minCommissionCent, commissionPpm, stampDutyPpm, isDefault }[]`
- `polling`: `{ enabled, intervalMs }`
- `gist`: `{ enabled, token?, gistId? }`（可选）
- `tencent`: `{ enabled, token?, fileId?, tradesSheetId?, openingsSheetId?, metaSheetId? }`
- `ui`: 上次打开的标签页等。
- token 只存本地，永远不进入导出文件、日志或页面源码。

## 4. 持仓派生

对每个标的：

1. 找到该标的的期初持仓（v1 最多一条）。
2. 若存在，参与计算的交易 = `tradedAt >= effectiveAt`；否则 = 全部交易。
3. 按 `tradedAt` 升序、`createdAt` 升序排序。
4. 初始数量/成本来自期初持仓：`quantity`、`costMilli`。
5. 买入：
   - `quantity += q`
   - `costMilli += amountMilli + feeMilli`
6. 卖出：
   - `costRemovedMilli = roundHalfUp(costMilli * q / quantity)`
   - 已实现盈亏 += `amountMilli - feeMilli - costRemovedMilli`
   - `quantity -= q`
   - `costMilli = quantity > 0 ? costMilli - costRemovedMilli : 0`
   - 若 `quantity <= 0`，`costMilli = 0`
7. 持仓为负时不阻止，界面显示警告「持仓为负，请检查交易」；超出持仓的卖出部分按零成本计入已实现盈亏，结果可能失真。
8. 早于生效时间的交易标记「历史补录」，不参与上述计算，但保留在交易列表和分析数据中。
9. 单位成本 = `costMilli / quantity`，只在显示时计算（3 位小数，四舍五入），不写入存储或备份。

边界：

- 期初持仓生效时间改早，原本历史补录的交易进入当前窗口；改晚则相反。全部自动重算。
- 同一标的出现多条期初持仓（仅可能来自导入）：取 `effectiveAt` 最新的一条，并在界面提示。
- 无期初持仓时，从第一笔交易开始重放。

## 5. 费用

### 5.1 公式

单位：`amountMilli`（milliCNY）、`*Ppm`（ppm）、`*Cent`（分）。

```
amountMilli      = priceMilli * quantity
commissionCent   = max( roundHalfUp(amountMilli * commissionPpm / 10_000_000), minCommissionCent )
stampDutyCent    = side === "sell" ? roundHalfUp(amountMilli * stampDutyPpm / 10_000_000) : 0
feeMilli         = (commissionCent + stampDutyCent) * 10
```

- `roundHalfUp`：四舍五入到整数分。
- 买入净支出 = `amountMilli + feeMilli`；卖出净收入 = `amountMilli - feeMilli`。
- 显示：成交额、成本总额、费用 2 位小数；单位成本 3 位小数。
- 交易表单实时显示：成交额、佣金、印花税、总费用、净额。
- 不校验卖出数量 ≤ 持仓。

### 5.2 费用预设

- 设置页可增删改；至少保留一条默认预设。
- 初始默认：`minCommissionCent=500`、`commissionPpm=250`（万 2.5）、`stampDutyPpm=500`（万 5）。
- 录入时选预设，把三个数值**复制进交易**；之后改预设不影响历史。
- 单笔交易可编辑这三个数值。
- 「按当前预设批量重算」：在记录页多选交易 → 选预设 → 确认 → 只更新三个数值并重算费用。

## 6. 录入与编辑

- 新增/编辑交易：标的、方向、时间、价格、数量、费用预设、账户、理由、标签、备注。
- 时间默认当前，可改到过去（补录）。
- 价格精度按标的：股票 2 位、ETF 3 位；超出拒绝并提示。数量为正整数。
- 标的为指数时禁止保存交易。
- 交易时间早于该标的期初持仓生效时间时，表单提示「将记为历史补录」。
- 删除交易需二次确认。
- 记录列表支持按标的、方向、日期范围、标签筛选；历史补录带标记。
- 期初持仓：在设置页管理；按标的编辑生效时间、数量、单位成本（最多 3 位小数）；系统存总成本（milliCNY），不存单位成本；界面显示「当前窗口 N 笔 / 历史补录 M 笔」。

## 7. 行情

### 7.1 源与优先级

> 具体字段映射、实测编码/限流与坑见 `docs/research/market-data-endpoints.md` §2–§3；本节只保留源顺序与行为。

| 顺序 | 源 | 请求 | 编码 | 可用环境 |
|---|---|---|---|---|
| S1 | 东方财富 | `https://push2.eastmoney.com/api/qt/ulist.np/get?...`；失败再试 `.../api/qt/ulist/get?...`（两者在不同 IP 上各有失败案例）。参数 `pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3&secids=<...>&fields=f2,f3,f4,f12,f13,f14,f18,f124` | UTF-8 | 壳 + 桌面 |
| S2 | 腾讯批量 | `https://qt.gtimg.cn/q=<ids>` | GBK | 桌面（`TextDecoder('gbk')`）；壳（charset 解码） |
| S3 | 新浪 | `https://hq.sinajs.cn/list=<ids>` + `Referer: https://finance.sina.com.cn/` + 浏览器 UA | GB18030 | 仅壳（桥可设 Referer；桌面受 CORS 限制） |
| S4 | 腾讯分时 | `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=<id>` | UTF-8 | 详情页分时（后续） |
| S5 | 本地缓存 | 内存 | — | 全部失败时兜底 |

- N = 11–30；S1 一轮一个请求（上限 100）。N > 100 时按 100 分批，批次之间间隔 ≥ 200ms。
- 东财结果按 `fid=f3` 排序，**必须按 `f12`+`f13` 合并，不能按数组顺序**。
- 每个行情快照记录 `source`、`updatedAt`（源时间戳）。

### 7.2 字段

统一行情快照：`lastMilli`、`prevCloseMilli`、`openMilli`、`highMilli`、`lowMilli`、`changeMilli`、`changePpm`、`quoteAt`（epoch 毫秒）、`source`。

- 显示精度按标的 `priceDecimals`：股票 2 位、ETF 3 位、指数 2 位；不要按源返回的字符串原样显示（新浪会把股票补成 3 位、指数补成 3–4 位）。
- 停牌/无数据：保留上一快照并标记 `stale`，显示「—」，不能显示成 `0.000`。
- 指数与 ETF 使用相同字段；指数不显示持仓信息。
- 时间戳解析：东财 `f124`（秒）；腾讯 `[30]`（`yyyyMMddHHmmss`，北京时间）；新浪 `[30]`/`[31]`（日期/时间）。

### 7.3 轮询

- 默认 5 秒；可配置 3–60 秒；可关闭。
- 仅当页面可见且处于开市时段（周一至周五 09:15–11:30、13:00–15:00，Asia/Shanghai）自动轮询。
- 无节假日日历：若开市时段内时间戳长时间不前进，显示「可能休市」。
- 手动刷新按钮：忽略间隔立即请求；1 秒防抖；不重置熔断。
- 页面隐藏时停止；恢复可见时立即刷新一次。

### 7.4 失败与切换

- 单源超时 4 秒（桥请求 `timeout` 设 5000ms）。
- 按 S1 → S2 → S3 顺序尝试；成功即本轮结束，**不主动混源**。
- 某源返回缺项：缺的标的保留上一快照并标 `stale`，不用另一源补齐。
- 失败计数：
  - 连续 1 次失败：300ms 后重试一次。
  - 连续 2 次：标记 degraded，切下一源。
  - 连续 3 次：标记 down，熔断 60 秒；之后半开探测一次。
  - 成功即清零。
- 全部源失败：沿用缓存；顶部红色横幅「行情不可用，最后成功 HH:mm:ss」；轮询间隔 ×1.5 退避，上限 30 秒；成功恢复用户设定间隔。
- 交易录入、编辑、备份永远不依赖行情是否可用。

### 7.5 展示

- 行情栏显示当前源与数据时间；`stale` 标的显示黄点。
- 持仓总市值 / 总盈亏只汇总有行情的持仓；缺行情的显示「—」并提示。
- 显示精度：现价/涨跌额/今开/最高/最低/昨收按标的 `priceDecimals`；涨跌幅 2 位；成本总额/市值/盈亏/费用/成交额 2 位；**单位成本 3 位**。
- 红涨绿跌。

## 8. 标的搜索

- 首选本地代码表：按代码、名称、拼音搜索。
- 排序：代码精确 > 代码前缀 > 名称精确 > 名称前缀 > 拼音精确/前缀 > 其他。
- 输入 6 位代码：按代码段推断市场并列出候选；`000001` 同时出现 `sh000001 上证指数` 与 `sz000001 平安银行`。
- 结果标注市场与类型（股票 / ETF / 指数）。
- 在线兜底（可选）：壳内经桥请求东财 suggest JSONP（`searchapi.eastmoney.com/api/suggest/get?...&cb=cb`）或腾讯 smartbox；桌面仅用本地表。
- 选中后：加入自选、记交易（股票/ETF）、设置期初持仓（股票/ETF）；指数只能加入自选。

## 9. 存储

- IndexedDB 数据库 `stock-app`，版本 1。
- Object stores：
  - `trades`（keyPath `id`；索引 `instrumentId`、`tradedAt`）
  - `openingPositions`（keyPath `id`；索引 `instrumentId`）
  - `watchlist`（keyPath `instrumentId`）
  - `settings`（keyPath `key`）
  - `meta`（keyPath `key`；`schemaVersion`、`lastBackupAt`、`lastSyncAt`）
  - `mirrorIds`（keyPath `entityId`；`remoteRecordId`）
- 写入先落本地，再标记 `syncState = pending`（若镜像开启）。
- 启动时执行 schema 迁移；版本不匹配时拒绝启动并提示恢复。
- 尝试 `navigator.storage.persist()`；在设置页显示是否获得持久化。
- 行情快照只存内存，不持久化。

## 10. 备份与恢复

### 10.1 本地导出 / 导入

导出：

1. 生成备份 JSON（见 10.5）。
2. 在点击事件内同步构造 `File`。
3. `navigator.canShare({ files })` 为真时调 `navigator.share({ files })`（分享面板 → 存储到文件）。
4. 否则回退：`navigator.clipboard.writeText(json)` + 可全选的 textarea。

导入：

1. 隐藏的 `<input type="file" accept="application/json,.json">` 或粘贴 JSON。
2. `FileReader.readAsText` → `JSON.parse`。
3. 校验 `app`、`formatVersion`、`checksum`。
4. 金额字段接受元字符串或数字，费率接受百分比字符串（也兼容小数/ppm）；解析后转 milli/ppm。
5. 若交易价格超出标的 `priceDecimals`，按精度四舍五入并列出警告（最多前 20 条），不阻塞恢复。
6. 展示摘要：交易数、期初持仓数、自选数、日期范围。
7. 提示先保存当前数据（生成预恢复备份，供复制/分享）。
8. 用户确认后整体替换全部 stores；重新加载页面。

### 10.2 GitHub Gist（可选）

- 设置页填 PAT（`gist` scope）与可选 gistId；空 gistId 时首次创建私有 gist。
- 文件：`stock-app-backup.json`，内容同 10.5。
- 数据变更后 debounce 60 秒自动推送；手动「立即备份」。
- 显示最后成功时间；失败显示状态，不影响本地使用。
- token 只存本地，不进入导出文件。

### 10.3 腾讯文档智能表格镜像

> 字段类型、`decimalPlaces` 语义、MCP 鉴权与建列 caveat 见 `docs/research/market-data-endpoints.md` §5。

- 传输：腾讯文档官方 HTTP MCP `https://docs.qq.com/openapi/mcp`；壳内走 `http_request`，桌面禁用（CORS）。
- 客户端：vendor pwa-plus 的 `web/mcp/mcp-client.mjs`（`McpSession`），固定版本并保留出处注释；transport 在壳内接到 `http_request`。
- 认证：`Authorization: <token>`；token 运行时输入，只存本地。
- 配置：`fileId`、`tradesSheetId`、`openingsSheetId`、`metaSheetId`；提供「测试连接」与表发现（`smartsheet.list_tables`）。首次可调用 `add_table` 创建 `stock_trades`、`stock_openings`、`stock_meta`，或让用户选已有表。
- 表结构（字段标题用英文 snake_case）：
  - `stock_trades`：
    - `trade_id` text、`instrument_id` text、`side` text、`traded_at` dateTime、`quantity` number
    - `price` currency（人民币，3 位小数）
    - `min_commission` currency（人民币，2 位小数）
    - `amount` / `commission` / `stamp_duty` / `fee` currency（人民币，2 位小数，**计算列**）
    - `commission_ppm` / `stamp_duty_ppm` number（**权威列**，整数 ppm）
    - `commission_rate` / `stamp_duty_rate` text（`"0.025%"` / `"0.05%"`，**展示列**，由 ppm 生成）
    - `account` text、`rationale` text、`tags` text（逗号分隔）、`note` text
    - `created_at` / `updated_at` dateTime、`deleted` checkbox
  - `stock_openings`：`opening_id` text、`instrument_id` text、`effective_at` dateTime、`quantity` number、`cost` currency（人民币，2 位小数）、`note` text、`created_at` / `updated_at` dateTime、`deleted` checkbox。
  - `stock_meta`：`key` text、`value` text（`schema_version`、`last_sync_at`、`app_version`）。
- 字段类型与写入：
  - 金额列用原生 `currency`（`currencyType=1` CNY；`price` 3 位小数，其余 2 位）；写入 `number_value`（元）。
  - 费率权威列用 `number`（ppm 整数）；展示列用 `text` 百分比字符串。**不使用原生百分比字段**：其 fraction 语义在腾讯文档与企业微信文档间存在冲突，且不需要为它引入运行时探测。
  - 日期用 `dateTime`，写入 `string_value`（毫秒时间戳字符串）；`deleted` 用 `checkbox` + `bool_value`。
  - 计算列只用于展示；恢复一律用原始字段重算。
- 建列（开发期一次性验证，不进入运行时）：
  - 用真实 token 试 `add_fields` 是否接受 `propertyCurrency`；失败则提示在腾讯文档 UI 手工建列（CNY；price 3 位、其余 2 位），App 用 `list_fields` 校验后只写记录。
  - 用真实 token 做一次写入/读回验证（price `4.067`、`min_commission` `5.00`、`commission_ppm` `250`），确认 `list_records` 返回一致；这是开发期验证，不是运行时逻辑。
- 同步：
  - 数据变更后 debounce 60 秒；手动「立即同步」。
  - 只推送 `syncState = pending` 的行；按 `trade_id` / `opening_id` 在 `mirrorIds` 中查远程 record id：有则 `update_records`，无则 `add_records` 并记录返回 id。
  - 删除用软删除（`deleted = true`），不物理删除。
  - 成功后 `syncState = synced`，更新 `last_sync_at`。
  - 恢复：分页 `list_records`（100/页）读取全部，过滤 `deleted`，校验后整体替换本地。
- 单向只读：文档内手改不会被导回，下次同步覆盖。
- 错误分类：401/400006（token 无效）、400007（无超级会员）、超时、SSE 未关闭、工具缺失、网络失败；分别给出中文提示。
- 调用量：个人使用远低于免费 2,000 次/天；不轮询 MCP。

### 10.4 自动提醒

- 设置页显示最后备份时间（本地导出 / Gist / 腾讯镜像分别显示）。
- 超过 7 天无任何备份时，首页显示提醒条。

### 10.5 备份 JSON 格式

```json
{
  "app": "stock-app",
  "formatVersion": 1,
  "appVersion": "1.0.0",
  "exportedAt": 1760000000000,
  "checksum": "sha256:<hex>",
  "data": {
    "trades": [
      {
        "id": "0f1c...",
        "instrumentId": "sh510300",
        "side": "buy",
        "tradedAt": 1760000000000,
        "price": "4.067",
        "quantity": 1000,
        "minCommission": "5.00",
        "commissionRate": "0.025%",
        "stampDutyRate": "0.05%",
        "account": "",
        "rationale": "计划内",
        "tags": ["低吸"],
        "note": "",
        "createdAt": 1760000000000,
        "updatedAt": 1760000000000
      }
    ],
    "openingPositions": [
      {
        "id": "9a2b...",
        "instrumentId": "sh510300",
        "effectiveAt": 1760000000000,
        "quantity": 1000,
        "cost": "4072.00",
        "note": "",
        "createdAt": 1760000000000,
        "updatedAt": 1760000000000
      }
    ],
    "watchlist": [
      { "instrumentId": "sh600519", "addedAt": 1760000000000, "sortOrder": 0 }
    ],
    "feePresets": [
      {
        "id": "default",
        "name": "默认",
        "minCommission": "5.00",
        "commissionRate": "0.025%",
        "stampDutyRate": "0.05%",
        "isDefault": true
      }
    ],
    "polling": { "enabled": true, "intervalMs": 5000 }
  }
}
```

- 金额字段为**元字符串**（`price`、`minCommission`、`cost`）；费率为**百分比字符串**（`commissionRate`、`stampDutyRate`）。
- 不存单位成本，不写计算列（成交额/佣金/印花税/费用）；恢复时重算。
- 导入兼容数字形式（金额 `4.067`、费率 `0.00025`），解析后统一转 milli/ppm。
- 不包含任何 token、PAT、MCP 配置或其他秘密。
- `checksum` 对 `data` 的规范化 JSON（键排序）做 SHA-256。
- `formatVersion` 不匹配时拒绝导入并提示。

## 11. 界面

移动优先，中文，浅色为主（可跟随系统深色）。底部三个标签：

### 行情

- 头部：标题、行情源徽标、数据时间、刷新按钮。
- 汇总：总市值、总盈亏（仅含有行情的持仓）。
- 「持仓」段：标的、现价、涨跌幅、数量、单位成本、盈亏；点击进详情。
- 「自选」段：标的、现价、涨跌幅；点击进详情。
- 空状态：搜索标的 / 添加自选。

### 标的详情

- 行情卡：现价、涨跌、涨跌幅、今开/最高/最低/昨收、时间戳、来源。
- 持仓卡（若持有）：数量、成本总额（2 位）、单位成本（3 位）、市值、浮动盈亏、已实现盈亏。
- 该标的交易列表（历史补录带标记）。
- 操作：买入、卖出、设置期初持仓、加入/移出自选。
- 指数不显示交易与期初持仓操作。

### 记录

- 筛选：标的、方向、日期范围、标签。
- 列表：时间、名称、方向、价格（按标的精度）、数量、成交额（2 位）、费用（2 位）、标签、历史补录标记。
- 新增按钮；点击行编辑；删除二次确认。

### 交易表单

- 标的搜索（或预填）、方向切换、时间、价格、数量、费用预设、账户。
- 实时费用预览：成交额、佣金、印花税、总费用、净额。
- 「更多」折叠：理由、标签、备注。
- 保存校验：标的可交易、价格 > 0 且不超过标的精度（股票 2 位、ETF 3 位）、数量为正整数、时间必填。
- 价格显示按标的精度；单位成本显示 3 位；成本总额/成交额/费用显示 2 位。
- 指数禁止保存。

### 设置

- 费用预设（增删改、设默认）。
- 期初持仓（列表、编辑生效时间/数量/单位成本、显示当前窗口与历史补录笔数）。
- 轮询（开关、间隔 3–60 秒）。
- 备份与恢复（导出、导入、最后备份时间）。
- GitHub Gist（可选）。
- 腾讯文档镜像（配置、测试连接、立即同步、从镜像恢复、状态）。
- 存储（持久化状态、用量估算）。
- 关于（版本、壳内/桌面状态、链接到 GLOSSARY/ADR）。

### 通用状态

- 顶部桥状态：壳内 / 桌面。
- 行情失败横幅（不阻塞操作）。
- 离线时：本地记录可用，行情显示失败，备份到 Gist/腾讯失败但本地可导出。

## 12. 非功能

- 安全：无第三方运行时脚本/字体/CDN；token 仅本地；日志与错误提示不打印 token；HTTPS。
- CSP：`default-src 'self'`；`connect-src` 允许东财、腾讯、新浪、`api.github.com`、`docs.qq.com`；`img-src 'self' data:`；`style-src 'self' 'unsafe-inline'`；`script-src 'self'`。若真机发现 CSP 影响壳注入的桥，以桥可用为底线调整并记录。
- 测试：Vitest。
  - 纯逻辑单测：金额解析/格式化、费用公式、持仓派生（锚点、补录、改生效时间、负持仓）、行情解析（三源 fixture）、失败切换状态机、备份校验和、搜索排序。
  - 存储测试可选：`fake-indexeddb`。
  - 真机手工清单：桥、行情、GBK 源、分享导出、文件导入、腾讯镜像、离线、清缓存后恢复。
- 性能：代码表懒加载；行情每 5 秒只更新变化的行；交易列表分页或虚拟滚动（数据量 > 500 时）。
- 可访问性：点击目标 ≥ 44px；表单有 label；对比度满足基本可读。

## 13. 部署

- 技术栈：Vite + TypeScript + 原生 DOM，无 UI 框架。
- 仓库：`virgosoy/stock-app`（用户创建后配置 remote）。
- 构建：`npm ci && npm run build`；base `/stock-app/`。
- GitHub Actions 发布 `dist/` 到 Pages。
- 无 Service Worker。
- 代码表由 `npm run build:instruments` 手动生成并提交；CI 使用提交产物。
- 页面显示版本号与构建时间。

## 14. 验收标准

1. 录入一笔买入，持仓数量/单位成本/费用正确；录入一笔卖出，已实现盈亏正确。
2. 设置期初持仓后，当前持仓 = 快照 + 生效时间之后交易；改生效时间后自动重算，跨边界交易在「当前」与「历史补录」间移动。
3. 不阻止卖出超过持仓；持仓为负时显示警告。
4. 费用预设可选；交易保存三个数值；改预设不影响历史；批量重算可用。
5. 搜索 `000001` 同时出现上证指数与平安银行；ETF 可交易；指数不能记交易。
6. 行情：东财单请求覆盖 11–30 只；3 秒与 5 秒轮询可用；切源与熔断按规则工作；全部失败时显示横幅且可继续录入。
7. 壳内腾讯/新浪 GBK 源可用（若壳解码未通过验收，则自动只用东财并标注）。
8. 导出：壳内可通过分享面板保存 JSON；桌面可复制 JSON。
9. 导入：文件与粘贴均可；校验和错误、版本不符时拒绝；替换前有确认与预恢复备份。
10. 腾讯镜像：测试连接、首次建表/选表、同步交易与期初持仓、软删除、从镜像恢复。金额列是原生人民币，费率以 ppm 数字列为权威、文本百分比列仅展示；计算列只展示、恢复时重算。token 不出现在导出文件与日志。
11. Gist（可选）：创建私有 gist、更新、恢复。
12. 交易理由/标签可录入、编辑、展示、筛选。
13. 壳清空数据后，可从导出文件或腾讯镜像恢复。
14. 桌面浏览器可开发 UI 与本地数据；行情/备份按环境降级。
15. 价格精度：股票 2 位、ETF 3 位；超精度输入被拒绝；单位成本显示 3 位且不写入存储/备份；成本总额 2 位；停牌显示「—」而不是 `0.000`。
16. 北交所、可转债、LOF、REITs 不在代码表，搜索不到、不能录入。
17. 外部格式：导出/腾讯表的金额为元（原生人民币列或元字符串），费率为百分比字符串；JSON 与腾讯镜像往返后费率仍为 250/500 ppm；单位成本不出现在导出或镜像中。

## 15. 里程碑

- **M1 数据核心**：项目骨架、IndexedDB、代码表、交易 CRUD、费用、持仓派生、期初持仓。
- **M2 行情**：三源解析、轮询、失败切换、行情/详情/自选 UI。
- **M3 备份**：本地导出/导入、腾讯文档镜像、（可选）Gist。
- **M4 收尾**：真机 E2E、性能与错误状态、部署、文档。

v1 在 M1–M4 全部完成后发布。

## 16. 后续（见 `draft.md`）

- PWA manifest / Service Worker。
- 导入/恢复的合并模式（按 UUID 去重、冲突展示）。
- 腾讯文档镜像双向同步或手改导回。
- A 股节假日日历。
- 分时图 / K 线。
