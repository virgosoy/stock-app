# 09: GitHub Pages 部署

**What to build:** 用 GitHub Actions 把应用构建并发布到 GitHub Pages，生产路径为 `/stock-app/`；页面显示版本与构建时间；在壳内打开一次，确认桥与本地数据正常。没有 Service Worker。

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

- [x] 在用户明确授权 push 之前，只准备 workflow 与本地构建验证，不执行 push。
- [x] 生产构建的 base 为 `/stock-app/`，代码表与静态资源路径正确。
- [ ] push 到主分支后自动部署到 `https://virgosoy.github.io/stock-app/`。（workflow 已就绪；待用户授权 push 后验证）
- [x] 生产页面能加载代码表、打开 IndexedDB、录入交易；无控制台错误。
- [x] 设置页显示版本与构建时间；确认没有注册 Service Worker。
- [ ] 在 iPhone 14 / iOS 16.1.1 壳内打开一次，状态显示「壳内」，本地数据可持久化。

## Comments

2026-12-18: 已实现 workflow 与本地生产构建验证（未 push，未触发真实 Pages 部署）。
- 新增 `.github/workflows/deploy.yml`：push 到 `master` 或 `workflow_dispatch` 触发，Node 22，`npm ci` → `npm test` → `npm run build`，经 `actions/configure-pages`、`upload-pages-artifact`、`deploy-pages` 发布 `dist/`；权限 `contents: read`、`pages: write`、`id-token: write`，并发组 `pages`。
- `vite.config.ts`：生产构建与 `npm run preview` 的 `base` 均为 `/stock-app/`（开发仍为 `/`）；通过 `define` 注入 `__APP_VERSION__`（读取 `package.json`）与 `__BUILD_TIME__`（构建时 ISO 时间）。新增 `src/app/ui/build-info.ts` 与 `src/env.d.ts`。
- 设置 → 关于显示版本、构建时间、环境与 Service Worker 实际注册数量（iOS/WKWebView 下异步检测 `getRegistrations()`）。
- 本地验证：`npm run build && npm run preview` 后用无头 Chrome 打开 `http://localhost:4173/stock-app/`（验证时 4173 被占用，改用 `--port 4174`，路径相同），确认 JS/CSS 与 `/stock-app/data/instruments.json` 均为 200、代码表 7002 条、IndexedDB 写入交易并刷新后持仓保留、设置页显示版本 `0.1.0` 与构建时间、`navigator.serviceWorker.getRegistrations()` 为 0、控制台无 error/warning。全量单测 236 个通过，`npm run build` 通过。
- 评审修正：统一 `APP_VERSION` 来源（`domain/backup.ts`、腾讯客户端与关于页均使用构建注入的 `package.json` 版本）；Service Worker 检测改为只统计 `/stock-app/` base 范围内的注册；`deploy.yml` 将 `pages`/`id-token` 权限收窄到 deploy job；关于页补充 GLOSSARY/ADR 链接。
- 待办：用户在 GitHub 仓库 Settings → Pages → Source 选择「GitHub Actions」并授权 push 后，确认自动部署与线上地址；真机 iPhone 14 / iOS 16.1.1 壳内打开确认「壳内」且数据持久化（本地无壳环境，未执行）。注：规格 §12 要求的 CSP meta 尚未实现，未纳入本工单。
