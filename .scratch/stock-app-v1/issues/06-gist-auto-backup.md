# 06: Gist 自动备份（可选）

**What to build:** 在本地备份之外，允许用户配置一个 GitHub PAT，把同一份备份 JSON 自动推送到私有 Gist，并能从 Gist 恢复。token 只存本地，不进入导出文件或日志。

**Blocked by:** 05（本地备份导出/导入）

**Status:** ready-for-agent

- [ ] 设置页可填写 PAT 与可选 Gist ID；没有 ID 时首次创建私有 Gist。
- [ ] 数据变更后 debounce 60 秒自动推送；提供「立即备份」。
- [ ] 显示最后成功时间与失败原因；失败不影响本地使用。
- [ ] 支持从 Gist 读取并恢复，复用本地导入的校验与确认流程。
- [ ] token 只存本地，不出现在导出、日志、错误提示中。
- [ ] 桌面与壳内都能调用 GitHub API；壳内走桥，桌面走 fetch。
