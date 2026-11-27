# 明确采用与独立收益反馈交付

对应阶段 4 R04-T04F。与已交付的 T04V 合计完成 T04 工程范围；T05 完整闭环、T06 三真实项目十二场景及阶段退出门槛保持未完成。

## 用户旅程

普通回答完成并持久化真实提供回执后，在「引用计量」选择「记录采用 / 收益」，再选择具体的当轮引用。预览展示历史标题与原版本；表单分别填写是否采用、实际任务、收益观察、理由和可追溯依据。默认采用尚未决定、收益未知。打开和取消不保存决定，成功保存返回本机回执，可再核对历史或更正。

明确采用不自动产生正收益；未采用不自动产生负收益。正负观察必须明确采用、填写任务、理由与依据，并标记为人工观察，不冒充独立实验、执行结果或已验证知识。反馈不修改原知识、范围或验证状态，不进入任务 Usage 的收益升级算法，不调用模型或发布 Skill。

## 身份、并行和恢复

反馈绑定已有完成引用的轮次、会话、项目、条目、知识修订和引用摘要；宿主拒绝跨项目、伪造身份或摘要。旧引用没有摘要时保持未知，不查询当前经验补造历史正文或版本。

存储只追加反馈历史，从最新事件读取当前决定，不另存可漂移的计数副本。BEGIN IMMEDIATE 内核对原引用与期望反馈修订；另一处更正后旧表单不能覆盖，仍保留用户输入。重复确认同一决定返回已有回执，不重复累计。写入故障整次回滚，恢复后可重试。

流内表单复用既有草稿机制，按会话、引用与反馈修订隔离。允许字段按卡片类型分别核对，反馈草稿不能写知识范围字段。页面刷新及应用重启保留输入。原引用入口使用限定单会话的精确轮次查询，不受最近一页截断影响，也不扫描其它会话或私人目录。

## 实际验证

| 检查 | 结果 |
| --- | --- |
| 全量 npm test | 1526 项：1521 通过、5 跳过、0 失败 |
| npm run check | 356 文件通过 |
| 定向反馈 / 会话 / 壳测试 | 52 项通过，其中反馈存储、投影、草稿、历史专项 14 项 |
| 开发版完整反馈旅程 | 40 条断言、12 张截图 |
| 当前 macOS arm64 产物同一旅程 | 40 条断言、12 张截图 |
| 既有经验与版本闭环 / 证据质量 / 长会话 | 84 / 40 / 59 条断言通过 |
| 壳 / 项目 / slash / 配置 | 60 / 54 / 54 / 48 条断言通过 |

真实 Electron/SDK/IPC/SQLite 验证默认未知、取消、采用但收益未知、缺依据拒绝、两条人工依据、另一 SQLite 连接更正、旧表单保留输入、刷新与重启、跨项目拒绝、插入故障回滚和恢复重试，以及四个反馈修订的历史。反馈动作未新增模型请求、任务收益或知识修订。

已打开开发态与本次产物的采用回执、深色冲突提示、重启草稿、反馈历史和 360px 窄窗口深色截图；关键内容、操作和反馈状态可见，未见本轮新增横向溢出。验收脚本按预期反馈版本等待表单，取消须完成最终回执后才继续下一操作；页面重载用新文档标记核实，未以旧页面状态替代恢复证据。

## 产物、证据及边界

app.asar SHA-256：`808aa23e41415cff9db5ea147d3d76688badb8c466a7bb4831d85a0104833841`。十个相关生产源码文件逐字节匹配工作区。清单只移除了 scripts、build、devDependencies 和 keywords；与本机 app-builder-lib 的 cleanupPackageJson 规则一致。name、version、main、type 和生产 dependencies 与工作区相同。没有将经处理的 package.json 说成逐字节一致。

- [定向测试](assets/2026-11-27-reference-feedback/focused-tests.txt)
- [完整测试](assets/2026-11-27-reference-feedback/full-tests.txt)
- [开发态结果](assets/2026-11-27-reference-feedback/development-result.json)
- [本次产物结果](assets/2026-11-27-reference-feedback/packaged-result.json)
- [产物源码与清单核对](assets/2026-11-27-reference-feedback/package-proof.json)
- [证据清单](assets/2026-11-27-reference-feedback/evidence-manifest.json)
- [采用但收益未知](assets/2026-11-27-reference-feedback/packaged-03-adopted-benefit-unknown.png)
- [并行更正拒绝覆盖](assets/2026-11-27-reference-feedback/packaged-07-stale-feedback-dark.png)
- [重启草稿](assets/2026-11-27-reference-feedback/packaged-08-draft-after-restart.png)
- [只读反馈历史](assets/2026-11-27-reference-feedback/packaged-10-feedback-history.png)
- [窄窗口深色表单](assets/2026-11-27-reference-feedback/packaged-12-feedback-narrow-dark.png)

本轮每次反馈旅程仅用一次本机 HTTP/SSE SDK 请求建立提供回执，真实模型调用为 0，所有任务与收益资料为隔离合成夹具。界面中人工正面反馈不证明真实语义收益。macOS 产物未签名、未公证。Windows 版本与反馈旅程及证据上传已接入 CI，但未实际运行。

下一项 T05：把来源确认、Skill 提炼、审阅保存、后续召回和反馈连成同一次工程验收，不能只用分别通过的组件替代。T06 仍需新范围与预算下的三真实项目十二场景人工评测；旧模型额度不复用。阶段 2/3 的跨日、休眠、平台与人工恢复门槛不由本轮替代。
