# stock-app

自用的 A 股交易记录 + 行情网页。无服务器，托管在 GitHub Pages，运行在自签名 iOS 壳（WKWebView，iPhone 14 / iOS 16.1.1），桌面浏览器用于开发与降级使用。

## 状态

**M1 数据核心已完成**：交易 CRUD、费用/预设、持仓派生、期初持仓、静态代码表、行情/记录/设置 UI。

- 规格：`.scratch/stock-app-v1/spec.md`
- 工单：`.scratch/stock-app-v1/issues/`
- 外部接口事实：`docs/research/market-data-endpoints.md`
- 领域语言：`GLOSSARY.md`
- 决策：`docs/adr/`
- 后续项：`draft.md`

## 开发

```bash
npm install
npm run dev          # 桌面浏览器开发
npm test             # Vitest 单测
npm run build        # tsc + vite build
```

真机/壳内验证：`npm run dev` 后用壳打开 `http://<电脑 IP>:5173/`（仅开发用），或部署到 GitHub Pages 后打开 `https://virgosoy.github.io/stock-app/`。

## 代码表

`public/data/instruments.json` 是随页面发布的静态标的全量表（7,002 条：5,249 股票 + 1,746 ETF + 7 指数）。

```bash
npm run build:instruments
```

- 主源：新浪 Market Center `hs_a` / `etf_hq_fund`
- 补充：guidebee `china-stock-data`（停牌 A 股）
- 产物提交到仓库；CI 不依赖网络。
- 范围：沪深股票 + ETF + 指数；不含北交所、可转债、LOF、REITs。

## 技术口径

- 金额内部用整数 `milliCNY`（1 元 = 1000）；单位成本不存储，按 `costMilli / quantity` 计算，显示 3 位小数。
- 价格精度按标的：股票 2 位、ETF 3 位、指数 2 位。
- 期初持仓是带生效时间的快照锚点；当前持仓 = 快照 + 生效时间之后的交易。
- 腾讯文档镜像：金额用原生人民币列；费率以 ppm 数字列为权威、文本百分比列仅展示；本地是唯一事实源，单向同步。
- 腾讯文档 MCP 接入与字段验证记录：`docs/tencent-mcp-verification.md`。
- v1 不做 PWA manifest / Service Worker。

## 部署

- 仓库：`virgosoy/stock-app`，线上地址 `https://virgosoy.github.io/stock-app/`。
- GitHub Actions：`.github/workflows/deploy.yml`；push 到 `master`（或手动触发 `workflow_dispatch`）后执行 `npm ci` → `npm test` → `npm run build`，发布 `dist/` 到 GitHub Pages。
- 首次部署前在仓库 Settings → Pages → Build and deployment → Source 选择「GitHub Actions」。
- Vite `base`：生产构建与 `npm run preview` 为 `/stock-app/`，开发服务器为 `/`。
- 本地验证生产构建：`npm run build && npm run preview`，打开 `http://localhost:4173/stock-app/`（代码表位于 `/stock-app/data/instruments.json`）。
- 不注册 Service Worker；设置 → 关于显示版本号（来自 `package.json`）、构建时间与 Service Worker 状态。
