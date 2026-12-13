# Draft / 后续想法（未排期）

## PWA 安装支持

v1 不做 PWA：不提供 `manifest.json`、不做「可安装」、不加 Service Worker。

原因：子应用运行在自签名 iOS 壳（WKWebView）内，壳不需要 PWA；壳的「清除缓存」也会删除离线数据并注销 Service Worker。详见 `../pwa-plus/docs/sub-app-development.md`。

以后若希望同一个应用也能在 Safari 里当独立 App 使用，再补：

- `manifest.json`（name、icons、display: standalone、start_url）
- 可选 Service Worker（离线兜底；注意 iOS 16.x 可能驱逐 SW 缓存）

在此之前，不要在代码里承诺 PWA 行为。

## 备份恢复的合并模式

v1 的恢复/导入是**整体替换**：先显示摘要并二次确认，替换前自动把当前数据再导出一份。

按交易 UUID 去重、冲突展示、增量合并留待以后评估。

## 腾讯文档镜像的双向同步

v1 是「本地唯一事实源 + 单向只读镜像」；在腾讯文档里手改不会被导回，下一次同步会覆盖。

双向同步需要冲突解决、删除同步、分页与调用量控制，留待以后评估。

## A 股节假日日历

v1 没有节假日日历，靠行情时间戳是否继续前进判断「可能休市」。

节假日日历（或交易所日历接口）留待以后。

## 分时图 / K 线

v1 不做图表。腾讯 `web.ifzq.gtimg.cn/appstock/app/minute/query?code=<id>` 已验证可用（UTF-8、CORS `*`、单只），可作为后续分时图数据源。
