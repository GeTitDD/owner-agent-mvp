# 阶段 5 任务

- [x] R05-T01 输入与候选合同：src/knowledge/dreaming-contract.mjs；有界精确来源、项目隔离、版本/证据摘要、严格 JSON 和五类约束；tests/dreaming-contract.test.mjs。
- [x] R05-T02 持久运行与决定：src/knowledge/dreaming-store.mjs；同库短事务、全来源重核对、结果原子去重、原始版本不变、追加人工决定与旧表单拒绝；tests/dreaming-store.test.mjs。
- [x] R05-T03 异步运行器：src/knowledge/dreaming-runner.mjs；独立无工具 SDK、精确发送许可、预算/窗口、暂停取消、迟到与创建超时、重启中断及重试；tests/dreaming-runner.test.mjs。
- [x] R05-T04 桌面旅程：desktop/main.cjs / preload.cjs / shell-compose.cjs / shell-stream.cjs / shell-blocks.cjs；明确范围确认、后台运行状态、原文对比、编辑和追加决定，不干扰草稿及普通对话。
- [x] R05-T05 至少 20 条固定标注材料；真实 SDK 本地协议夹具与 Electron 旅程，当前产物、针对性/全量回归及浅/深色/窄窗口实际截图检查并归档。
- [ ] R05-T06 人工质量与目标平台：新范围/预算下逐类核对重复、冲突、可共存、依据变化、跨项目独立证据及遗漏；Windows 同旅程实测。不用合成夹具勾选人工质量。

T01 → T02 → T03 → T04 → T05 → T06。完成底层任务不宣称用户旅程已交付，也不宣称阶段 5、阶段 4 人工门槛或整体目标完成。

T01/T02/T03 内部工程基础：63 项新专项、82 项含相关回归、全量 1585 通过/5 跳过，363 文件语法通过；既有桌面闭环 57 条断言通过。证据：docs/reviews/2026-11-28-dreaming-foundation-delivery.md。新 Dreaming 界面尚未接入，不能代替 T04/T05/T06。

T04/T05 工程交付：流内 /整理记忆、后台状态、原文比较、草稿与追加决定；二十条合成固定标注材料，开发态/当前 macOS 产物各 84 条断言、21 张截图；全量 1600 通过/5 跳过。详见 docs/reviews/2026-11-28-dreaming-desktop-delivery.md。固定回复不计作 T06 人工语义质量，Windows 已接 CI 未运行，阶段 5 保持未完成。
