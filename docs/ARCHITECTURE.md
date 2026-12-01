# 当前架构

产品边界见 [PRODUCT.md](PRODUCT.md)，领域命名见 [GLOSSARY.md](../GLOSSARY.md)，关键决定见 [ADR](adr/)。

## 运行时

```mermaid
flowchart TD
  Shell[Electron 卡片壳与桌宠] --> Preload[白名单 contextBridge]
  Preload --> Main[主进程与 IPC 授权]
  Main --> Rules[src 业务规则]
  Rules --> Owner[(项目 / 会话 / 观察 SQLite)]
  Rules --> Knowledge[(范围记忆 / 不可变修订 SQLite)]
  Rules --> Pi[Pi 只读会话]
  Pi --> Provider[用户配置的模型服务]
  Rules --> Git[本地只读 Git 观察]
  Rules --> Optional[单独授权的同步 / 分享 / 导出]
```

`desktop/` 负责界面和 IPC 适配，规则置于 `src/`。渲染器不直接访问文件系统；`desktop/preload.cjs` 暴露限定方法，主进程核对调用来源。`web/`、`bin/`、`adapters/` 及可选 `integrations/`、`plugins/` 是其它入口，不作为桌面首次使用前置条件。

## 边界

- 对话工具面固定为 `read / grep / find / ls / skill`，创建会话后再次核对；技能和被读文件不能授予执行或写权限。
- 观察 Git 时使用隔离的临时状态视图，避免来源配置过滤器执行或写来源索引。每个项目单独授权，状态采样不读取所有源码或证明任务完成。
- `src/write-gate.mjs` 按目的地判定写入：自有、项目、外发及删除有不同确认要求。模型推理请求与分享、导出、同步分开描述，见 [安全策略](../SECURITY.md)。
- 数据按项目和作用域隔离；同步不自动裁决冲突；失效来源和并行旧表单不能静默覆盖新决定。

## 对话轮次 Module

`src/chat-turns.mjs` 提供 `send / cancel / steer / rewind` Interface，集中解析会话范围、读取本轮记忆、过滤失效历史、管理准备期停止与流式合并，并记录完成引用。主进程只保留窗口来源核对与事件传输；模型通过已有 Pi Adapter 接入，测试在同一 Seam 替换为本机模型或确定性回复。

界面通过 `ChatSessionStore` 保存问题和展示文本，再将已保存问题的 `sourceSeq` 交给轮次 Module；重试沿用该身份，不重复保存问题。两个 SQLite 库仍各自持有事实与审计，不声称一次跨库原子提交。轮次关闭后忽略迟到事件，已完成回答不会因引用回执失败被改为模型失败。

记忆桌面 Adapter 通过 `MemoryVersions.inspect / prepareRollback / rollback` 核对固定修订与回退；项目归属、摘要和预览身份由该 Module 内部检查。整理列表与运行/候选读取通过 `DreamingStore` 的项目作用域 Interface，桌面不再自行查询记忆表补足权限条件。

## 记忆链路

`src/knowledge-loop/` 处理提炼与复用，`src/knowledge/` 处理审阅、引用、修订及 Dreaming。来源节选、人工确认与验证状态分别保存。回答绑定引用版本，后续更正不改写旧回答。

Dreaming 固定本轮材料版本，生成非破坏性候选。接受候选与启用活跃版本分别确认；启用前检查范围、条件、例外与证据。回退通过新操作切换活跃依据，保留原文、旧修订和审计，而非删除历史。

SQLite 是内容与不可变修订的权威存储；Markdown 用于经检查的交换与导入导出。共享规范只读，项目记忆可写，不把文件路径相同当作相同项目身份。

## 数据与资源

实际路径及隔离方式见 [DEPLOYMENT.md](DEPLOYMENT.md)。`--user-data-dir` 只控制桌面目录，知识库需另行设置。凭据不写入 `companion.json`，密钥值不返回渲染器。

92 项固定版本第三方技能保存在 `resources/skills/`，保留来源清单与校验摘要。公开版本不预装桌宠美术，自定义包从 userData 加载；无资源时桌宠窗口保持隐藏，首次启动直接打开主面板。原始第三方文件不统一格式化，许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 验证与已知限制

`tests/` 验证规则与存储，`scripts/e2e/` 用真实 Electron/IPC/数据库配合隔离夹具验证旅程。视觉变更需打开本轮截图。模型夹具不能替代真实效果评价，macOS 运行不能替代 Windows 原生验收；长期运行与跨项目语义质量仍需按 [路线图](ROADMAP.md) 继续验证。

更深的历史子系统说明集中在 [文档导航](README.md) 的技术参考中。
