# 09: GitHub Pages 部署

**What to build:** 用 GitHub Actions 把应用构建并发布到 GitHub Pages，生产路径为 `/stock-app/`；页面显示版本与构建时间；在壳内打开一次，确认桥与本地数据正常。没有 Service Worker。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 在用户明确授权 push 之前，只准备 workflow 与本地构建验证，不执行 push。
- [ ] 生产构建的 base 为 `/stock-app/`，代码表与静态资源路径正确。
- [ ] push 到主分支后自动部署到 `https://virgosoy.github.io/stock-app/`。
- [ ] 生产页面能加载代码表、打开 IndexedDB、录入交易；无控制台错误。
- [ ] 设置页显示版本与构建时间；确认没有注册 Service Worker。
- [ ] 在 iPhone 14 / iOS 16.1.1 壳内打开一次，状态显示「壳内」，本地数据可持久化。
