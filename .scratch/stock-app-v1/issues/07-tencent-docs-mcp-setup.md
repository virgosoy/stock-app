# 07: 腾讯文档 MCP 接入与字段验证

**What to build:** 在设置页配置腾讯文档 HTTP MCP 的 token、文件与表；用网页侧 MCP 客户端完成连接、工具发现、三张表的发现或创建，并用一行探针验证人民币金额和 ppm 费率的写入/读回一致。失败时有可区分的中文错误。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 壳内「测试连接」成功，能列出智能表格相关工具。
- [ ] 能发现或创建 `stock_trades`、`stock_openings`、`stock_meta` 三张表。
- [ ] 探针写入 price `4.067`、min_commission `5.00`、commission_ppm `250`，读回值一致。
- [ ] 金额列使用原生人民币（CNY）；费率权威列是 ppm 数字，展示列是文本百分比；不使用原生百分比字段。
- [ ] 401/400006、400007、超时、工具缺失、CORS/桌面环境分别给出可区分的中文提示。
- [ ] token 只存本地，不出现在日志、导出或页面源码中。
- [ ] 记录一次性验证结果（字段类型、小数位、读回值）到规格或 README 附近。
