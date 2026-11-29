# 同次提炼、复用与反馈闭环交付

对应阶段 4 R04-T05，工程验收完成；T06 人工语义质量、阶段 4 及整体目标保持未完成。

## 用户旅程与修复

从空知识库开始，通过 `/记灵感` 捕获合成工作原文，预览并确认模型发送范围，经内置 pstack 方法和实际 SDK 提炼，在流内审核适用条件、例外和项目归属，再保存为待验证知识。后续问题的实际 SDK 请求包含同一条知识修订及边界；从该轮引用继续记录采用与收益。

完整旅程发现新提炼卡片误报「旧卡没有保存引用版本」。先以闭环断言复现，再补全宿主列表到提炼、列表及流卡片的引用摘要传递。保留旧卡和真实过期卡的拒绝机制，不通过取消版本核对修复。

反馈覆盖默认未知、取消、采用但收益未知、缺理由或依据拒绝、人工正面观察、另一连接更正后拒绝旧表单、刷新和应用重启恢复草稿、跨项目拒绝及写入失败后重试。正面反馈不修改知识验证状态。批准过的提炼候选保留来源关联，反馈不额外生成候选。

## 验证与视觉检查

| 检查 | 结果 |
| --- | --- |
| 全量 npm test | 1527 项：1522 通过、5 跳过、0 失败 |
| 定向回归 | 58 项通过 |
| npm run check | 356 文件通过 |
| 同次闭环：开发态 / 当前 macOS arm64 产物 | 各 57 条断言、16 张截图 |
| 人工原文 / 执行记录提炼 | 71 / 64 条断言通过 |
| 采用反馈 / 经验版本闭环 | 40 / 84 条断言通过 |
| 壳 / 项目 / slash / 配置 | 全部通过，原始输出见归档 |

已实际打开本次产物的发送确认、适用条件和例外、保存知识、采用但收益未知、深色并行冲突与窄窗口深色截图。正文换行、操作入口、保留输入和错误提示可读，没有观察到本轮新增横向溢出。

产物 app.asar SHA-256：`42095823093c23aac2d00457eb990aaca190a970e57de80241a4e1bcbbbf34ad`。八个相关生产源码逐字节匹配工作区；运行字段一致，package.json 开发元数据按打包器规则删减，不宣称其逐字节相同。

## 证据

- [开发态结果](assets/2026-11-27-experience-closed-loop/development-result.json)
- [当前产物结果](assets/2026-11-27-experience-closed-loop/packaged-result.json)
- [产物核对](assets/2026-11-27-experience-closed-loop/package-proof.json)
- [完整测试](assets/2026-11-27-experience-closed-loop/full-tests.txt)
- [定向测试](assets/2026-11-27-experience-closed-loop/focused-tests.txt)
- [语法检查](assets/2026-11-27-experience-closed-loop/syntax-check.txt)
- [修复前新卡失败证据](assets/2026-11-27-experience-closed-loop/fresh-card-baseline.txt)
- [发送范围确认](assets/2026-11-27-experience-closed-loop/packaged-00a-source-consent.png)
- [条件与例外审核](assets/2026-11-27-experience-closed-loop/packaged-00c-knowledge-review.png)
- [同一来源正式知识](assets/2026-11-27-experience-closed-loop/packaged-00d-saved-knowledge.png)
- [采用但收益未知](assets/2026-11-27-experience-closed-loop/packaged-03-adopted-benefit-unknown.png)
- [并行冲突](assets/2026-11-27-experience-closed-loop/packaged-07-stale-feedback-dark.png)
- [窄窗口深色](assets/2026-11-27-experience-closed-loop/packaged-12-feedback-narrow-dark.png)
- [全部证据清单](assets/2026-11-27-experience-closed-loop/evidence-manifest.json)

## 未覆盖与下一步

每次闭环为两次 loopback SDK 请求，真实提供商调用为 0。临时项目、合成原文和人工反馈不能计入三真实项目十二场景语义验收；旧真实模型额度已耗尽，本轮未扩大外发范围。Windows 旅程和产物上传已加入 CI，但尚未运行。macOS 产物未签名、未公证。

T05 工程完成；T06 仍需独立确认输入范围及新模型额度。阶段 2/3 的跨日、真实休眠、Windows 和隔日人工恢复门槛保持待验收。后续工程继续阶段 5 的异步整理候选，不将当前相似度扫描冒充语义 Dreaming。
