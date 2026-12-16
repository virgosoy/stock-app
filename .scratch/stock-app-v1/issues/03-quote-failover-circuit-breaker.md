# 03: 多源切换与熔断

**What to build:** 当东方财富主源失败时，自动切换到腾讯、再切换到新浪；单源连续失败会进入熔断，恢复后再探测。同一轮只使用一个源，全部失败时沿用缓存并退避，界面明确显示当前源。

**Blocked by:** 01（行情主源与手动刷新）、02（轮询与开市时段）

**Status:** ready-for-agent

- [x] 源顺序为东财 → 腾讯 → 新浪；成功即本轮结束，不主动混源。
- [x] 单源 1 次失败后重试一次；连续 2 次标记 degraded 并切下一源；连续 3 次标记 down 并熔断 60 秒；成功后计数清零。
- [x] 单源缺项时保留上一快照并标陈旧，不用另一源补齐。
- [x] 全部源失败时沿用缓存，显示「行情不可用，最后成功 HH:mm:ss」，轮询间隔 ×1.5 退避，上限 30 秒。
- [x] 界面显示当前源；壳内不支持 GBK/GB18030 时自动只用东财并说明。
- [ ] 腾讯（GBK）与新浪（GB18030）解析 fixture 覆盖中文名、时间戳、停牌；壳内真机验证至少一条 GBK 源。

## Comments

2026-12-16: 已实现（fixture 与自动降级已完成；真机 GBK 源验证待人工在壳内确认）。
- 新增 `src/quotes/encoding.ts` / `transport.ts`：`fetch`（桌面）与 `http_request` 桥（壳内，`{method,url,headers,timeout}` → `{status,headers,body}`）统一传输；检测 `TextDecoder` GBK/GB18030 能力，字符集解码失败或出现替换字符时抛 `CharsetUnsupportedError`。
- 新增 `src/quotes/tencent.ts` / `sina.ts` / `sources.ts`：按东财 → 腾讯（GBK）→ 新浪（GB18030，带 Referer/UA）顺序适配；`fixtures/tencent-*.gbk` 与 `sina-*.gb18030` 为真实编码字节，覆盖中文名、北京时间戳、停牌/状态码；缺项由单源成功但缺标的的测试覆盖（不跨源补齐）。
- 新增 `src/quotes/failover.ts`：单源失败 300ms 重试一次；连续 2 次 degraded 切下一源；连续 3 次 down 并熔断 60 秒后半开探测；成功清零；单轮成功即结束不混源。
- 新增 `src/quotes/service.ts`：壳内启用三源（运行时发现不支持 GBK/GB18030 自动永久降级为仅东财并暴露标记）；桌面 GBK 可用时启用东财+腾讯，不可用时仅东财；暴露当前源。
- `src/quotes/poller.ts`：全部源失败时轮询间隔 ×1.5 指数退避（上限 30 秒，不短于用户设置），成功后恢复。
- `src/app/store.ts` / `ui/quote.ts` / `pages/positions.ts`：全部失败沿用缓存并标陈旧；行情栏显示当前源与「不支持 GBK/GB18030，仅用东财」提示；持仓页脚注说明源顺序。
- 单测 111 个通过（新增解析、编码、传输、切换状态机、服务源选择、退避）；`npm run build` 通过。
- 真机待验：壳内（pwa-plus 已实现按响应 charset 解码）请求腾讯/新浪，确认中文名与时间戳正常；若旧壳拒绝非 UTF-8，页面会自动仅用东财并显示说明。
