# 行情、代码表与腾讯文档 MCP：已验证事实

状态：参考文档（非规格）。最后核对：2026-12-13 / 2026-12-14。
用途：M2 行情、M3 备份与排错时先读这里，避免重复调研。选型与行为以 `.scratch/stock-app-v1/spec.md` 为准；本文只记录「接口是什么、返回什么、有什么坑」。

## 0. 速查

| 主题 | 结论 |
|---|---|
| 行情主源 | 东方财富 `push2.eastmoney.com` 的 `ulist`，UTF-8、CORS `*`、单请求 ≤100 只 |
| 行情备源 | 腾讯 `qt.gtimg.cn/q=`，GBK、CORS `*`、单请求 ≤200 只 |
| 行情第三源 | 新浪 `hq.sinajs.cn/list=`，GB18030、无 CORS、需 Referer + UA |
| 代码表 | 新浪 Market Center `hs_a` + `etf_hq_fund`；guidebee 补停牌；当前 7,002 条 |
| 腾讯文档 | 原生 `currency` 可用；费率用 ppm 数字权威 + 文本百分比展示 |
| 标的 ID | `sh600519` / `sz000001` / `sh000001`；secid 为 `1.600519` / `0.000001` |
| 价格精度 | 股票 2 位、ETF 3 位、指数显示 2 位 |

## 1. 标的 ID、类型与精度

- 规范 ID：`<market><code>`，小写市场前缀 + 6 位代码。例如 `sh600519`、`sz000001`、`sh000001`。
- secid：`<market>.<code>`，沪 `1`、深 `0`。例如 `1.600519`、`0.000001`、`1.000001`。
- **指数与股票可能同码不同市场**：`1.000001` 是上证指数，`0.000001` 是平安银行。类型不在 secid 里，必须靠代码表或搜索结果携带。
- 价格精度：

| 类型 | 代码段 | tick | 小数位 |
|---|---|---|---|
| 沪深股票（含创业板/科创板） | 沪 60/68、深 00/30 | 0.01 | 2 |
| ETF | 沪 51/52/53/55/56/58、深 15 | 0.001 | 3 |
| 指数 | 固定清单 | — | 显示 2 |

- 停牌/退市可能返回 `0.00` 或状态码；按「无行情」处理，不显示成 `0.000`。

## 2. 行情源

### 2.1 东方财富（主源）

批量快照：

```
https://push2.eastmoney.com/api/qt/ulist.np/get
  ?pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3
  &secids=1.600519,1.510300,0.159915
  &fields=f2,f3,f4,f12,f13,f14,f18,f124
```

- 另有 `.../api/qt/ulist/get` 路径。两条路径在不同 IP 上各有失败案例（TLS 被重置）；实现时先试一条，失败再试另一条。
- 编码 UTF-8；CORS `Access-Control-Allow-Origin: *`。
- 单请求实测可覆盖 60、80、100 只；N ≤ 100 时一轮一个请求即可。
- 限流按 IP，且会波动：一次测试中 20 只连续快速请求全部 200；另一次测试中 1–2 次后即断 TLS。必须批量、退避、准备备源。
- 字段：

| 字段 | 含义 |
|---|---|
| `f2` | 最新价（`fltt=2` 时是 JSON 数字） |
| `f3` | 涨跌幅（%） |
| `f4` | 涨跌额 |
| `f12` | 6 位代码 |
| `f13` | 市场：`1` 沪、`0` 深 |
| `f14` | 名称 |
| `f15` | 最高（应用追加请求，用于行情卡） |
| `f16` | 最低（应用追加请求，用于行情卡） |
| `f17` | 今开（应用追加请求，用于行情卡） |
| `f18` | 昨收 |
| `f124` | 行情时间，Unix 秒 |

- 结果按 `fid=f3`（涨跌幅）排序，**必须按 `f12`+`f13` 合并，不能按数组顺序**。
- 上面的验证命令只请求了基础字段；应用为详情行情卡额外请求 `f15,f16,f17`（最高/最低/今开），缺项按「—」显示。
- `fltt=2` 返回 JSON 数字，尾零会丢（`1542.0`、`4.067`）；不要从返回值推断精度，按标的类型格式化。
- 个股详情可用 `.../api/qt/stock/get?secid=1.600519&fltt=2&invt=2&fields=...`；批量场景不需要。

### 2.2 腾讯批量（备源）

```
https://qt.gtimg.cn/q=sh600519,sz000001,sh000001
```

- 编码 **GBK**（`Content-Type: ...; charset=GBK`）；CORS `*`。
- 单请求实测可带 200 只；无效代码会被静默省略。
- 桌面用 `TextDecoder('gbk')`；壳内需要桥按响应 charset 解码（pwa-plus 已实现，E2E 见工单）。
- 每只一行 `v_<symbol>="..."`，字段按 `~` 分割：

| 索引 | 含义 |
|---|---|
| `[1]` | 名称 |
| `[3]` | 最新价 |
| `[4]` | 昨收 |
| `[5]` | 今开 |
| `[30]` | 时间 `yyyyMMddHHmmss`（北京时间） |
| `[31]` | 涨跌额 |
| `[32]` | 涨跌幅 |
| `[33]` | 最高 |
| `[34]` | 最低 |

- 腾讯返回真实精度：股票 2 位、ETF 3 位、指数 2 位（个别指数源会多几位，仍按标的精度显示）。

### 2.3 腾讯分时（详情页）

```
https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=sh600519
```

- UTF-8、CORS `*`；**严格单只**，逗号/分号多代码会返回 `code:-1`。
- 适合选中标的的分时图；不要用它做 N 只轮询。

### 2.4 新浪（第三源）

```
https://hq.sinajs.cn/list=sh600519,sh000001,sz399001,sz399006
Referer: https://finance.sina.com.cn/
User-Agent: <浏览器 UA>
```

- 响应头：`Content-Type: application/javascript; charset=GB18030`；body 为 GB18030（「贵州茅台」字节 `B9 F3 D6 DD C3 A9 CC A8`）。
- 缺 `Referer` 或 UA 会 403；没有 CORS 头，**桌面浏览器 fetch 不可用**，只能壳内走桥。
- 字段（逗号分隔）：

| 索引 | 含义 |
|---|---|
| `[0]` | 名称 |
| `[1]` | 今开 |
| `[2]` | 昨收 |
| `[3]` | 最新价 |
| `[4]` | 最高 |
| `[5]` | 最低 |
| `[8]` | 成交量 |
| `[9]` | 成交额 |
| `[30]` | 日期 |
| `[31]` | 时间 |
| `[32]` | 状态码 |

- 新浪会把股票补成 3 位（`1542.000`），指数给 3–4 位（`3629.0979`）；**显示必须按标的精度**，不能原样输出。

### 2.5 已淘汰/不可用

- Yahoo `query1.finance.yahoo.com`：v7 quote 已 401，v8 有 CORS 限制，429 常见。
- Stooq：已 404，且无 A 股。
- 新浪行情桌面 fetch：无 CORS + Referer 要求，不可行。

## 3. 轮询与限流

- 当前关注规模 11–30 只；3–5 秒一轮，一轮一个东财请求即可。
- 请求超时 4 秒；桥 `timeout` 设 5000ms。
- 失败退避：间隔 ×1.5，上限 30 秒；成功恢复用户设定。
- 全失败沿用缓存；交易录入不依赖行情。
- 单源缺项时保留上一快照并标陈旧，不用另一源补齐。

## 4. 代码表

### 4.1 新浪 Market Center

股票（含北交所）：

```
https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData
  ?page=1&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page
```

ETF：

```
同 URL，node=etf_hq_fund
```

计数：

```
同 URL，.getHQNodeStockCount?node=hs_a
同 URL，.getHQNodeStockCount?node=etf_hq_fund
```

- `hs_a` 共 5,582 条，含北交所 359；过滤 `symbol` 以 `sh`/`sz` 开头，再按代码段只收沪 60/68、深 00/30。
- `etf_hq_fund` 共 1,746 条（计数接口 1,747，实际少 1）；**不含 LOF/REIT**；包含新前缀 53/55，因此不要再按 51/56/58 过滤。
- 每页最多 100 条（`num` 更大也只返回 100）；股票约 56 页、ETF 约 18 页。
- 字段：`symbol`（如 `sh600519`）、`code`、`name`；无 pinyin，需本地生成。
- 不需要 UA/Referer；连续约 90 次请求未触发限流。

### 4.2 guidebee 补充停牌

```
https://raw.githubusercontent.com/guidebee/china-stock-data/main/data/company/companies.json
```

- 5,688 条；`stock_type` 取值 `hs_bjs`、`kcb`、`sh_a`、`sh_b`、`sz_a`、`sz_b`。
- 过滤 `sh_a` / `sz_a` / `kcb`，按 `symbol` 合并；可补新浪遗漏的 26 只停牌/长期停牌 A 股。
- 无 ETF、无 pinyin。

### 4.3 当前产物

- `public/data/instruments.json`：7,002 条（5,249 股票 + 1,746 ETF + 7 指数），约 1.2 MB。
- 生成：`npm run build:instruments`；产物提交，CI 不依赖网络。
- 指数固定清单：`sh000001` 上证指数、`sz399001` 深证成指、`sz399006` 创业板指、`sh000300` 沪深300、`sh000016` 上证50、`sh000688` 科创50、`sz399905` 中证500。
- pinyin：`pinyin-pro` 生成全拼与首字母；ETF 名称含基金公司，全拼较长但不影响搜索。

## 5. 腾讯文档智能表格 MCP

### 5.1 端点与鉴权

- 官方端点：`https://docs.qq.com/openapi/mcp`，Streamable HTTP。
- 认证头：`Authorization: <token>`（官方配置是裸 token；服务端也接受 Bearer 形式）。
- token 是空间级 MCP token，需腾讯文档超级会员，有效期 1 年；只在运行时输入并本地保存。
- **无 CORS**：桌面浏览器 `fetch` 被拦；壳内走 `http_request` 桥可用。
- MCP 客户端（代际探测、SSE 解析、`Mcp-Session-Id`）参考 pwa-plus 的 `web/mcp/mcp-client.mjs`；stock-app 复制固定版本，不跨仓库运行时依赖。

### 5.2 智能表格字段类型

| 类型 | `field_type` | 写入键 | 说明 |
|---|---|---|---|
| 文本 | `text` | `text_value` | — |
| 数字 | `number` | `number_value` | 支持小数位 |
| 货币 | `currency`（REST 26） | `number_value` | `currencyType=1` 为人民币；`decimalPlaces` 0–4 |
| 百分比 | `percentage`（REST 28） | `number_value` | 存小数；`decimalPlaces` −1–4 |
| 日期 | `dateTime` | `string_value` | 毫秒时间戳字符串 |
| 复选框 | `checkbox` | `bool_value` | — |
| 单选/多选 | `singleSelect`/`select` | `option_value` | 选项文本需完全匹配 |

- `list_records` 对货币/百分比返回普通 JSON 数字（double），**没有货币符号、没有尾零**；格式由字段属性决定。
- `DecimalPlaces` 是显示格式：`-1` 显示原值、`0` 整数、`1`–`4` 固定小数位。记录值类型是 double；官方没有「写入时按小数位舍入」的说明。
- 百分比写入的小数语义存在文档冲突：第三方 MCP 示例是 `0.75 = 75%`，企业微信同类接口写「50 即代表 50%」。**不要依赖原生百分比做权威数据**。
- `add_fields` 的官方 REST 支持 `propertyCurrency` / `propertyPercentage`；MCP 参考里未列出这两个属性，能否通过 MCP 建列需真机验证一次；失败就在腾讯文档 UI 手工建列。

### 5.3 本项目采用的字段方案

- 金额（price / amount / cost / fee / min_commission）：原生 `currency`，人民币；price 3 位、其余 2 位；写入 `number_value` 元。
- 费率：`commission_ppm` / `stamp_duty_ppm` 用 `number` 存整数 ppm（权威）；`commission_rate` / `stamp_duty_rate` 用 `text` 存 `"0.025%"` 仅展示。
- 不使用原生百分比字段。
- 计算列只展示；恢复时用原始字段重算。
- 调用量：免费 2,000 次/天，Super 20,000，Super Plus 40,000；`list_records` 每页最多 100。个人使用远低于上限，不轮询 MCP。

## 6. 已知坑

- 东财 `push2` 对本机 IP 曾持续断 TLS；换路径（`.np` / `ulist`）或稍后重试，不要假设接口永远可用。
- 新浪与腾讯 `qt.gtimg.cn` 都是非 UTF-8；壳桥必须按 charset 解码，桌面用 `TextDecoder`。
- 新浪股票补 3 位、指数补 3–4 位；东财数字丢尾零；腾讯最接近真实精度。统一按标的精度显示。
- 停牌/退市可能返回 0 或状态码；显示「—」，不显示 0。
- 百分比字段的 fraction 语义不可靠；权威费率用 ppm。
- 腾讯文档 token 不能进公开的 GitHub Pages 资源，也不能写进日志/导出。

## 7. 验证命令（脱敏）

```bash
# 东财批量（注意 IP 限流）
curl -sS 'https://push2.eastmoney.com/api/qt/ulist.np/get?pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3&secids=1.600519,1.510300,0.159915&fields=f2,f3,f4,f12,f13,f14,f18,f124'

# 腾讯 GBK 批量
curl -sS 'https://qt.gtimg.cn/q=sh600519,sh510300,sh000001' | iconv -f GBK -t UTF-8

# 新浪 GB18030（必须带 Referer + UA）
curl -sS -H 'Referer: https://finance.sina.com.cn/' -A 'Mozilla/5.0' 'https://hq.sinajs.cn/list=sh600519,sh000001' | iconv -f GB18030 -t UTF-8

# 新浪全量代码表
curl -sS 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page'
curl -sS 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=100&sort=symbol&asc=1&node=etf_hq_fund&symbol=&_s_r_a=page'
```

## 8. 来源

- 腾讯文档 OpenAPI：字段类型/属性 `docs.qq.com/open/document/saas/openapi/smartsheet/field/*`；记录值 `.../record/value.html`；MCP 概览 `docs.qq.com/open/document/mcp/`。
- 腾讯文档字段类型实测：货币 26、百分比 28；`decimalPlaces` 语义、百分比小数冲突见 §5.2。
- pwa-plus：`docs/sub-app-development.md`、`docs/handoff/sina-gb18030-http-request.md`、`docs/handoff/tencent-docs-mcp-smartsheet.md`、`web/mcp/mcp-client.mjs`。
- 行情与代码表：2026-12-11 / 2026-12-13 本机 curl 实测；新浪、腾讯、东财三方响应样本。
- guidebee 数据集：`raw.githubusercontent.com/guidebee/china-stock-data`。
