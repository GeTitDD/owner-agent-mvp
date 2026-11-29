# 任务

- [x] R03-T01 实现 src/development-threads.mjs 的线程、修订、会话指针和来源边界；tests/development-threads.test.mjs 验证隔离、并行、回滚、窗口和未知状态。
- [x] R03-T02 在 desktop/main.cjs 与 desktop/preload.cjs 接入受控线程 IPC，继续会话沿用已有草稿与项目归属模型。
- [x] R03-T03 在 desktop/shell-compose.cjs、shell-blocks.cjs、shell-blocks-view.js、shell-development-threads.cjs 增加 /线程 及流内创建/关联/恢复卡片；不复制会话正文到卡片持久数据。
- [x] R03-T04 在 desktop/shell-stream.cjs 保持跨会话阅读位置、线程表单与来源状态；异步结果不落入另一线程。
- [x] R03-T05 用 scripts/e2e/desktop-development-threads.mjs 实测内部完整旅程，60 条断言与 6 张截图通过并打开检查；全量 1400 通过、5 跳过，334 文件语法与相关桌面回归通过。证据见 docs/reviews/2026-11-27-development-threads-delivery.md。
- [x] R03-T06 接入单一 Codex 普通文件的显式授权；24 项来源测试、56 条桌面断言和 10 张截图通过，含失败、轮转、归属、来源打开、停止落盘失败及不外发。当前 macOS 产物六项原生外部来源检查通过；原生选择器人工与 Windows 仍未验收。证据见 docs/reviews/2026-11-27-thread-external-delivery.md。
- [ ] R03-T07 建立并执行五次隔日人工恢复计时，按原始来源核对 60 秒恢复质量；不得以自动化代替。

T01 → T02 → T03/T04 → T05 → T06；T07 可在内部旅程可用后收集真实证据。所有任务完成且路线图原始门槛有证据才宣告阶段完成。
