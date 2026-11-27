# 第六阶段：活跃投影、实际召回与宿主证据接入

日期：2026-11-28。范围：R06-T03。T04/T05/T06 与整体目标保持未完成。

## 行为与读取合同

统一的 readActiveMemory 将当前项目和明确关联项目的具体修订投影到聊天、显式经验查询、关联资料、workspace 编译/复用及后续 Dreaming 来源。授权由宿主确定；多项目读取在一个 SQLite 快照中完成，按范围先筛选再取正文。完整工作台、同步和审计仍保留最新内容及所有历史，不改写知识正文。

版本管理只涉及整理影响的条目。未管理普通知识沿原确认流程使用。派生内容只有当前清单显式启用才可参与模型读取；回退后、经同步导入但无本地活跃清单、或改为领域范围的派生内容均不能绕过清单。被替代正式知识对应的旧经验不从底层重新出现。

实际内容与修订必须一致；回退恢复旧修订后，即使工作台另有新正文，召回、编译和下一次整理仍读取该固定原文。缺失修订、损坏摘要、归档/迁移或新风险不回落到最新正文冒充旧依据。稳定版本续用 Pi 会话，指针或关联范围变化释放旧缓存并创建新会话，历史对话作为历史补回而非当前知识。完成引用摘要与编译快照记录活跃指纹，旧引用、旧用量与旧消息不修改。

宿主解析器只解析本机真实身份：固定哈希灵感原文及片段、作业/尝试、补丁及产物、任务、运行及证据。先看归属头，再读取正文并校验产物哈希，不扫描目录或抓取外部链接。人工资料、生成/分析作业和 fake/fixture 运行均不能证明独立执行；同一流水线的多个 ref 归一到同一作业。跨项目指南仍要求至少两个项目的可追溯独立执行身份，且新增结论保持待验证。

视觉检查发现整理正文已有条件却提示“未记录”；现在仅从该类实际保存正文的精确尾段读取条件、例外和未知，不从自由文本猜测，也不建立第二份可编辑事实。

## 命令与证据

- `node --test tests/memory-versions.test.mjs`：[35 项专项通过](assets/2026-11-28-active-memory-projection/core-tests.txt)。包含真实编译/复用、当前与关联召回、后续整理、超过两千条、同步导入、旧经验隐藏、宿主来源重核对及上下文刷新。双进程原子性与回退测试继续保留。
- `npm test`：[1640 项，1635 通过、5 跳过、0 失败](assets/2026-11-28-active-memory-projection/full-tests.txt)。
- `npm run check`：[373 文件通过](assets/2026-11-28-active-memory-projection/syntax.txt)。
- `npm run e2e:desktop:active-memory`：[26 条断言](assets/2026-11-28-active-memory-projection/desktop-integration.txt)、[结构化结果](assets/2026-11-28-active-memory-projection/integration-result.json)，4 张截图。实际 Electron/IPC/SDK/SQLite，5 次本机回环请求，真实提供商调用 0。启用/回退由测试宿主调用底座执行，应用中的模型发送、引用落库、重启恢复和无模型来源读取走真实代码；不能称为完整用户操作旅程。
- `npm run e2e:desktop:dreaming`：[既有整理回归 84 断言](assets/2026-11-28-active-memory-projection/dreaming-regression.txt)、[结果](assets/2026-11-28-active-memory-projection/dreaming-result.json)，21 截图，4 次回环请求。
- `npm run e2e:desktop:experience-closed-loop`：[原文到采用反馈回归 57 断言](assets/2026-11-28-active-memory-projection/closed-loop-regression.txt)、[结果](assets/2026-11-28-active-memory-projection/closed-loop-result.json)，16 截图，2 次回环请求。

已打开并检查本轮修复后的[启用后实际引用](assets/2026-11-28-active-memory-projection/02-activated-reference.png)、[重启后深色窄窗口](assets/2026-11-28-active-memory-projection/04-restarted-narrow-dark.png)及[原有反馈深色窄窗口](assets/2026-11-28-active-memory-projection/closed-loop-narrow-dark.png)。[回退后引用](assets/2026-11-28-active-memory-projection/03-rolled-back-references.png)同时归档；完整本机目录为 .verify/active-memory-projection-final、.verify/active-memory-dreaming-regression、.verify/active-memory-closed-loop-regression。较早 .verify/active-memory-projection 为条件展示修复前的基线，不作最终交付证据。

## 环境、限制和下一项

macOS 本机开发态、Node 22、真实 Electron 和 SDK；没有读取真实用户项目资料或调用真实提供商，没有新增依赖。测试中跨项目运行、docker 元数据及所有建议为合成夹具，不是真实执行证明或语义收益验收。未重新打包；新增 Windows 开发态/打包态接入旅程及产物上传配置，但未执行，不能声称跨平台通过。

T04 仍需流内检查、完整来源比较、人工核对/理由、启用回执、当前版本/历史/回退、旧表单保护和草稿恢复，以及本地活跃投影失败的可恢复提示。T05 需由实际界面完成启用 → 新提问 → 回退 → 后续提问及当前打包产物旅程。T06 和前阶段人工/跨日/平台门槛继续保留。

本轮是无新启用操作入口的读取接入检查点。按 readme-release-updater 的内部改动规则，不提前更新 README 和用户发布说明宣称阶段六可用；完整用户旅程交付时再记录。
