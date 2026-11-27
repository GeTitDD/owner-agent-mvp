# 第六阶段：流内启用、版本审计与回退工程交付

日期：2026-11-28。范围：R06-T04/T05；结合已提交 T01–T03 完成工程闭环。T06 和持续目标保持未完成。

## 用户旅程与真实状态

/整理记忆 历史 → 已接受建议的「启用前检查」→ 展开固定原文、拟启用全文、项目范围及已解析证据 → 三项人工核对与说明 → 明确启用 → 新问题实际发送新依据 → 当前版本 / 回退 → 预览切换前具体修订并填写理由 → 明确回退 → 后续新问题实际发送原修订。重启后维持当前指针，旧消息与完成引用逐条保留。

启用前检查失败只给原因与重新检查入口，不给可绕过的启用表单。接受、人工核对、验证状态与启用分别记录；新知识仍待验证。工作台可以有更新正文，回退仍读取原具体修订。版本只管理整理影响的条目，不冻结整个项目。历史版本只读，不能借其它项目或旧预览改写指针。

当前活跃版本 / 版本历史沿原整理流显示，没有新增面板。审计可逐页查看人工理由、时间、版本和操作者；旧修订和原文保留，不宣称防篡改或 WORM。无模型及本机模型服务关闭时，来源读取、历史核对与明确回退继续可用。

本地活跃投影不可用时阻断本轮模型发送，明确显示来源错误，保留原问题并提供处理记忆后重试 / 取回问题，避免误导人修改模型配置。表单稍后处理保留输入；同版恢复草稿，版本变化后不能沿用旧核对许可。保存失败保留说明，正文、派生登记、版本和审计原子回滚，可原样重试。

## AC 对照

| 验收项 | 工程证据 | 覆盖限制 |
| --- | --- | --- |
| AC-CA-06-01 来源、范围、冲突阻断 | T01–T03 的真实 SQLite 证据/来源测试；流内失败没有启用表单，未核对不能提交，IPC 核对会话/项目 | 语义是否正确仍需人工质量验收 |
| AC-CA-06-02 并行旧版本保护 | 双真实进程竞争；实际界面遇另一窗口启用再回退，旧预览明确拒绝并保留说明，新预览核对项重置 | Windows 同旅程尚未执行 |
| AC-CA-06-03 启用、新提问、回退、后续提问 | 开发态和当前 macOS 产物各 59 断言；检查真实 SDK 请求正文与会话重建、完成引用及旧消息不变 | 固定回复只证明工程链路，不证明模型语义质量 |
| AC-CA-06-04 版本/来源/人工审计 | 原修订绑定、不可变追加版本/事件，历史分页与旧绑定核对；人工理由和来源摘要保留 | 不承诺防篡改或 WORM；撤回归属不靠回退复活 |
| AC-CA-06-05 模型不可用/中断恢复 | 关闭本机模型服务并清空模型配置后实际界面仍能回退；子进程在派生正文写入后硬退出，重开 SQLite 仍保留旧状态并可重新启用 | 关闭的是回环服务，没有宣称操作系统网络断网验收；跨设备冲突仍走原人工裁决 |

## 最终命令与证据

- [专项测试](assets/2026-11-28-memory-activation/contract-tests.txt)：`node --test tests/memory-versions.test.mjs tests/memory-desktop.test.mjs tests/chat-recovery.test.mjs`，48 项通过，含两个独立进程与硬退出恢复。
- [全量测试](assets/2026-11-28-memory-activation/full-tests.txt)：`npm test`，1650 项，1645 通过、5 跳过、0 失败。
- [语法](assets/2026-11-28-memory-activation/syntax.txt)：`npm run check`，375 个文件通过。
- [开发态完整旅程](assets/2026-11-28-memory-activation/development.txt)及[结果](assets/2026-11-28-memory-activation/development-result.json)：`npm run e2e:desktop:memory-activation`，59 断言、13 截图。
- [当前产物同旅程](assets/2026-11-28-memory-activation/packaged.txt)及[结果](assets/2026-11-28-memory-activation/packaged-result.json)：同一命令配 OWNER_AGENT_PACKAGED_EXECUTABLE，59 断言、13 截图。
- [既有整理回归](assets/2026-11-28-memory-activation/dreaming.txt)：84 断言、21 截图；来源到采用反馈[开发态](assets/2026-11-28-memory-activation/closed-loop.txt)和[当前产物](assets/2026-11-28-memory-activation/packaged-closed-loop.txt)各 57 断言、16 截图。
- 壳/项目/slash/配置：[60](assets/2026-11-28-memory-activation/card-shell.txt) / [54](assets/2026-11-28-memory-activation/card-projects.txt) / [54](assets/2026-11-28-memory-activation/slash.txt) / [48](assets/2026-11-28-memory-activation/config-box.txt) 条断言通过。[九段最终流水线](assets/2026-11-28-memory-activation/pipeline.json)全部 exitCode 0。

完整旅程每次 5 次本机回环 SDK 请求；整理回归 4 次，来源反馈回归每次 2 次。所有真实提供商调用均为 0，使用隔离临时项目/知识/会话/模型配置，不读取真实用户项目或现有凭据。

## 视觉验收与产物

已实际打开并检查本轮当前产物的[未核对阻断](assets/2026-11-28-memory-activation/00a-required-review.png)、[启用回执](assets/2026-11-28-memory-activation/00d-activation-receipt.png)、[深色 360px 回退表单](assets/2026-11-28-memory-activation/00e-rollback-narrow-dark.png)、[本地读取失败与恢复](assets/2026-11-28-memory-activation/00h-local-memory-unavailable.png)及[模型不可用时的回退回执](assets/2026-11-28-memory-activation/00i-offline-rollback.png)。13 张当前产物截图均在本目录归档；长中文、错误、禁用输入、不同状态和按钮无横向溢出或遮挡。核对表单明确显示完整项目，启用/回退徽章分别标识。

[构建记录](assets/2026-11-28-memory-activation/build.txt)：`npx electron-builder --mac dir --arm64`。当前 app.asar SHA-256：`b5809f50defe401465e3695cd2df514f0f326029b47a48000c88ad4d5db6d074`。[源码一致性](assets/2026-11-28-memory-activation/package-match.txt)：212 个 src/desktop 生产脚本与工作区逐字节一致；name/version/main/type/dependencies 运行字段一致，不要求打包器保留开发元数据。

环境：本机 macOS arm64、Node 22、真实 Electron/IPC/SDK/SQLite；产物未签名、未公证。Windows 开发态/打包态完整旅程已接 CI，未运行，不能用 macOS 通过替代。

较早 .verify/memory-activation 与 .verify/memory-activation-rechecked 是失败的验收脚本基线：前者等到旧表单就提前继续，后者误算夹具初始条目数。均通过原数据库核对后修正脚本，不作最终通过证据。.verify/memory-activation-flow-verified 与 .verify/memory-activation-development-final 为补齐无模型服务回退前的中间结果。有效最终目录以 pipeline.json 中 memory-activation-final-* 为准，没有重启已完成的最终阶段重复计数。

## 未完成门槛

T06 的 Windows、人工真实恢复/语义质量和前阶段的真实项目、跨日、隔日计时及真实硬件休眠门槛保持未完成。固定回复、合成审计和自动断言不证明实际人类收益。阶段七还缺两个项目的真实独立应用结果，不自动生成 Skill。

本轮为可见用户旅程，依 readme-release-updater 更新 docs/releases/release-notes.md 的 2026-11-28 合并块，并将 README 最新更新同步为唯一最新日期块；不提前宣称整体阶段或持续目标完成。
