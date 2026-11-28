# 技术关系提炼：保留原文对应、拒绝字面漂移，语义质量仍未通过

日期：2026-11-28（Asia/Shanghai）。代码基线 e043d71。本轮完成提炼约束与受限字面校验，不代表实际复用的语义质量或阶段四至七通过。

## 用户旅程与真实失败

沿用此前选定的一组真实项目片段，不新增外部来源。记录材料 → 预览范围 → 确认提炼 → 审阅并接受为仅来源项目的待验证知识 → 新会话提问，代理不手工修补生成正文，也不粘贴正文到新问题。

先前摘要把多个对象的比较压成含糊的一句话，后续回答据此改写字段关系。本轮先固定实际输入做三组各三次真实提炼对照：

| 方案 | 实际生成 | 结构接受 | 观察与失败 |
| --- | --- | --- | --- |
| 只强调原文关系 | 3 | 0 | 一次证据编号抄错，另两次对策超长；不能放宽校验来通过 |
| 补充精简要求 | 3 | 2 | 结构可接受仍不代表正确，拒绝条件与成功方向的文字表述有矛盾 |
| 明确拒绝/放行方向和长度余量 | 3 | 3 | 这组三份在对策或归因推断中保留了原文五条比较；仍只是代理诊断样本 |

随后在真实应用的三个隔离配置各走一遍提炼/接受/复用，共六次生成；其中一份草稿把变量改名，另一份把成员名抄错。流程成功并未保证技术字面保真，因此没有止于继续追加提示词。

## 实现与失败恢复

- 宿主提炼要求逐项保留操作数、比较符/否定词、参数顺序、单位及成功/失败方向。以通用控制流示例说明“拒绝条件任一为真就返回，均为假才继续”，不给具体项目的答案；给对策长度留余量，细节可放归因推断，硬长度、JSON、来源引用和人工资料验证边界不变。
- 对人工原文实际发送的前缀，宿主生成可识别简单比较式的依据。这个派生字段不外发，不从未发送尾部生成额外依据，不执行原文。
- 新写入前，核对对策、事实及明确以“原文”归因的推断中的简单比较；改名、拼写漂移、反向改写比较符时拒绝本条，不签发成功收据，不写半条经验，原文仍可重新预览和重试。明确标为推断的另行分析与未知不冒充原文。
- 不新增数据库列、不迁移/更正旧知识、不接受或拒绝既有修订，不自动提升验证状态，不改变模型权限或增加后台自动重试。

这是受限的字面检查：主要识别 ASCII 标识符/成员链与标识符或数字的简单比较，忽略空白差异；不是通用语言解析器，不能证明复杂表达式、覆盖完整性、自然语言条件方向或程序运行正确。没有可识别源比较时不会把它冒充普遍语义验证器；人工审阅与既有未验证标识继续保留。

[先红的提示约束测试](assets/2026-11-28-extraction-relations/red.txt)、[实际提炼器的原文漂移拒绝测试](assets/2026-11-28-extraction-relations/quote-gate-red.txt)及[解析边界失败记录](assets/2026-11-28-extraction-relations/parser-edge-red.txt)均保留。通过真实存储和来源读取验证，抄错比较时不落库，仍能重新预览；未发送尾部和宿主派生字段不进入模型资料。

## 实际结果与仍然失败的语义

只读回放上述三份应用草稿，新的校验允许保真的一份、拒绝改名与拼写漂移的两份；数据库摘要前后相同，无新增模型调用。[回放记录](assets/2026-11-28-extraction-relations/quote-gate-real-replay.json)。

加入校验后再用三个新隔离配置复走同一旅程，共六次真实生成，三次提炼均落为推断、代理审阅接受后仍为待验证；普通提问实际收到相同知识身份及修订，未出现工具续轮。但最终回答仍有质量问题：一份在自然语言里把成功方向说反，另一份对 undefined 值作了过强的边界断言，第三份核心说明较连贯但更广质量未证明。因此不把三次流程完成记作三次语义成功，不修改原始失败回答，独立人类标签仍为零。

本轮真实提供商生成合计 **21 次**：固定输入对照 9、校验前应用流程 6、校验后应用流程 6。全部使用既有 owner-deepseek/deepseek-flash 配置；API、问题/资料和调用明细仅留本机，仓库只存[汇总](assets/2026-11-28-extraction-relations/provider-summary.json)。用户的调用上限取消授权继续有效，21 是实用数量而非新上限。重复同一来源及代理新建记录，不计为三真实项目十二个独立场景、二十条实际既有记忆、真人采用或收益。

## 自动化、视觉与当前产物

- [定向测试](assets/2026-11-28-extraction-relations/quote-gate-focused.txt)：30 项通过，包含原文对应、复杂/不完整片段不乱截取的已覆盖边界、明确推断、实际发送范围、拒绝入库及重试。
- [全量测试](assets/2026-11-28-extraction-relations/full-tests.txt)：1672 项，1667 通过、5 跳过、0 失败；[语法](assets/2026-11-28-extraction-relations/syntax.txt)：384 文件通过。
- 人工来源完整旅程[开发态](assets/2026-11-28-extraction-relations/idea-extraction/result.json)及[当前 macOS 包](assets/2026-11-28-extraction-relations/packaged-idea-extraction/result.json)各 80 断言；[执行来源](assets/2026-11-28-extraction-relations/execution-extraction/result.json)79 断言。[六步流水线](assets/2026-11-28-extraction-relations/pipeline.json)全部 exitCode=0。全部是本机模型协议夹具，不计真实提供商调用。
- 视觉检查发现成功截图最初定位到旧卡，保留在 initial-visual-focus，不能作为新结果的有效截图。修正验收选择器及夹具标题，增加 --technical-quotes-only 后只重验相关场景，[开发态](assets/2026-11-28-extraction-relations/technical-visual-development/result.json)和[打包态](assets/2026-11-28-extraction-relations/technical-visual-packaged/result.json)各 10 断言通过，[两步定位复核](assets/2026-11-28-extraction-relations/visual-pipeline.json)全部成功，没有重跑其它已完成阶段。改动脚本通过语法和实际执行校验。

已实际打开检查拒绝原因与重新预览、正确重试落库后的浅色/深色窄窗口。当前包的[失败回执](assets/2026-11-28-extraction-relations/technical-visual-packaged/16-technical-quote-rejected.png)和[新经验卡](assets/2026-11-28-extraction-relations/technical-visual-packaged/17-technical-quote-retried.png)归档，未见横向溢出或控件遮挡。实际项目回答的截图只留本机；首次会话菜单遮挡后，重开同一试跑配置定向重拍，确认未新增提供商调用，不冒充隔日恢复或人类收益。

新 macOS 候选：.verify/extraction-relations/macos/mac-arm64/Owner Companion.app。ASAR SHA-256：5ee917b81c06bf8e1a02511b4717de139cb5a62537203acb35c30d0664df112d。[214 个生产脚本匹配工作区](assets/2026-11-28-extraction-relations/package-match.json)。环境为 macOS arm64、Node 22 驱动的真实 Electron/IPC/SDK/SQLite，未签名未公证。原隔日 b5809f50… 基线摘要不变；较旧 chat-citations 中间候选经[摘要核对后回收](assets/2026-11-28-extraction-relations/retired-builds.json)，保留既有 reviewed-boundaries 与恢复产物和数据。

Windows、独立人类语义/收益、二十条真实知识、跨日/工作日及硬件睡眠等门槛仍未完成。下一步继续针对回答中的自然语言方向和无依据边界作独立评估，不将字面核对扩称为正确性证明。发布说明合并到同日，本地提交，不推送；整体目标 active。
