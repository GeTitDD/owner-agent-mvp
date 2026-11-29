# 默认知识库位置说明更正与真实样本盘点（2026-11-28）

## 已确认的默认路径

`desktop/main.cjs` 的 `dbPath()` 将项目/会话库落到 OWNER_AGENT_DB 或桌面 userData/owner.sqlite；`knowledgeDbPath()` 则按 OWNER_KNOWLEDGE_DB → DOMAIN_CONTEXT_DB → ~/.domain-context/index.sqlite 选择知识库。`src/storage.mjs` 的 defaultDbPath() 与知识库最后一项一致。

此前 README 把 knowledge.sqlite 列在桌面目录树中，容易让人误认为只更换 userData 就隔离了知识。现已更正默认目录、两库优先级及隔离启动说明；这是文档修复，没有移动、迁移、新建或编辑实际数据库，也未修改应用路径逻辑。

## 本次只读盘点的结论与边界

2026-11-28 08:38（上海）只检查两个已知默认文件：macOS 桌面默认 owner.sqlite、默认 ~/.domain-context/index.sqlite，均不存在。因此没有打开数据库，元数据查询没有执行，更没有读取记忆正文或凭据。

这不证明本机没有真实记忆：实际启动的 userData、环境变量或宿主插件可能使用其它位置，本轮未验证这些覆盖来源，也未扫描个人目录查找其它数据库。真实样本**尚未选定**，数量未知；不是“已有样本不够二十条”的结论。阶段五仍缺实际库身份、真实来源核对和独立人工预标注。

本机盘点收据保留于 `~/.owner-agent/acceptance/real-memory-inventory-2026-11-28/metadata-inventory.json`，SHA-256 `85cc35d881155e6bee1d1c6ad5e1accbe216256bee22f250d9167523cdb6c79a`；没有将私人库或正文复制到仓库。已询问实际常用知识库路径，等待答复。不使用隔离验收库或合成夹具补齐二十条真实样本。

## 验证与发布范围

逐项对照上述两个代码函数；README 日期块与完整发布说明保持一致，Markdown 局部读回和 git diff --check 通过。只修改文档，无界面或行为变化，因此不重跑已完成的工程测试、打包或视觉旅程。

本次更正形成后续本地提交，不扩大此前待确认的 Windows 推送范围。该询问仍固定为截至 7a83153 的二十五个提交；后续新增文档不自动包含在授权中。真实模型调用为零，未推送或创建 PR。
