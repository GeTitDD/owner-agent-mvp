# 审阅边界召回修复与技术关系误读的负面实验

日期：2026-11-28（Asia/Shanghai）。代码基线 3d6ad71。完成已确认条件/例外的读取修复；实际模型的技术关系误读仍未修复，不代表阶段四至七或整体目标通过。

## 缺陷和用户旅程

「灵感 → 经验 → 审阅正文及适用条件/例外 → 接受为知识 → 新会话提问 → 核对引用卡」。实际试跑中，已确认条件/例外出现在正式正文，但引用卡与实际模型上下文紧接着又写“未记录”，前后矛盾。

先红测试通过真实存储、提升、审阅和召回复现：正文包含条件，但召回数组为空；多行条件同样丢失。[失败记录](assets/2026-11-28-reviewed-boundaries/red.txt)。原因是审阅将人工字段保存在既有固定尾段，读取端却仅识别 dreaming 来源的尾段，未识别经验审阅来源。

## 修复范围

仅在统一引用版本读取端补齐已知经验审阅来源的固定尾段：读取最后的确认段，支持多行适用条件和例外，重复分隔行等含糊格式不猜测；其它来源不从同名自由文本补造边界。已存在的结构化字段与原 dreaming 格式保持原优先级。

不加数据库列、不迁移旧数据、不修改正式正文、不根据来源经验的新版本覆盖已接受内容。读取固定修订时从该修订正文取边界，后续修订不会改变旧修订结果。新引用摘要包含正确边界，旧消息及实际提供收据保持原样，不回填过去的调用。

只读核对先前真实模型试跑中由代理审阅的一条旧记录，r1 现能读取一组条件与一组例外；数据库文件摘要前后相同，没有重新请求模型、复制知识或更新验证状态。[回放汇总](assets/2026-11-28-reviewed-boundaries/real-replay-summary.json)。该记录不是独立人类标签或新增真实样本。

## 技术关系误读：未采用的实验

另用精确冻结的旧失败请求作三次真实 DeepSeek 对照，只追加“保留比较两端、不要把并列字段拼成链式相等”的回答约束，不执行工具或新增材料。代理审读发现：两次仍把不同身份字段误读为相互一致，一次更谨慎但未证明语义正确。因此没有把这条回答约束写入生产代码，也没有把三次调用记作成功复用。

冻结输入故意保留原失败上下文，不能用该实验判断本轮边界读取修复的效果。摘要存在逐字段对应关系的歧义；下一步应检验提炼环节是否保留原证据中的具体技术关系，而不是只在回答末尾补一句“不要猜”。[负面实验汇总](assets/2026-11-28-reviewed-boundaries/reply-guard-negative-result.json)。原请求、模型回答和代理判断细节只留本机验收区，不提交其它项目原文或人工答案。

本轮真实提供商生成 3 次，全部计入，均正常结束且无工具调用。用户已取消调用次数上限；这三次是本轮选取的对照数量，不是恢复旧限额，也不代表独立人工预标注的十二场景已通过。

## 验证与视觉验收

- [定向测试](assets/2026-11-28-reviewed-boundaries/focused.txt)：60 项通过，覆盖实际审阅、多行字段、旧修订、任意来源拒绝、含糊尾段和记忆版本/回退边界。
- [全量测试](assets/2026-11-28-reviewed-boundaries/full-tests.txt)：1664 项，1659 通过、5 跳过、0 失败。[语法](assets/2026-11-28-reviewed-boundaries/syntax.txt)：382 文件通过。
- [开发态经验旅程](assets/2026-11-28-reviewed-boundaries/experience-loop/acceptance.json)与[当前 macOS 候选同旅程](assets/2026-11-28-reviewed-boundaries/packaged-experience-loop/acceptance.json)各 90 项通过。实际 SDK 请求和引用卡不再把已确认条件标为未记录。模型仅为本机协议夹具，不能代替真实语义质量。
- [既有引用反馈闭环](assets/2026-11-28-reviewed-boundaries/closed-loop.txt)：57 项通过；[启用/回退旅程](assets/2026-11-28-reviewed-boundaries/memory-activation.txt)：59 项通过。[六步最终流水线](assets/2026-11-28-reviewed-boundaries/pipeline.json)全部 exitCode=0。

未改壳或 IPC 接口，因此回归集中在经验召回、引用版本和启用/回退；未重复无关的已完成界面阶段。已实际打开开发态与当前包的四张边界截图，核对普通窗口、深色 360px 和长中文：原正文完整保留，引用卡中的条件和例外与其一致，不再出现错误的“未记录”。既有正文和结构化摘要会各显示一次相同条件，本轮不重排正文或布局。当前包[普通窗口](assets/2026-11-28-reviewed-boundaries/packaged-experience-loop/07b-reviewed-boundaries.png)、[深色窄窗口](assets/2026-11-28-reviewed-boundaries/packaged-experience-loop/07c-reviewed-boundaries-dark-narrow.png)已归档，其余截图留本机验收目录。截图是合成工程材料，不冒充实际项目的人工效果。

## 当前候选与未完成项

新 macOS 候选：.verify/reviewed-boundaries/macos/mac-arm64/Owner Companion.app。ASAR SHA-256：ef57f5a569cfa5e99675304ba75ffa23fbd0fee318afd6f1c30137277c48f977。[213 个生产脚本匹配工作区](assets/2026-11-28-reviewed-boundaries/package-match.json)，包含此前提炼目标与引用显示修复。环境为 macOS arm64、Node 22、真实 Electron/IPC/SDK/SQLite；未签名、未公证，Windows 未执行。原 b5809f50… 隔日基线摘要不变，未重置准备时间。

技术关系误读继续开放；独立人类语义质量、二十条实际既有知识、真实跨日/工作日、睡眠及 Windows 门槛均未完成。只在同一日期合并发布说明，本地提交，不推送。持续目标保持 active。
