# 阶段 4 工程检查点：技能执行许可与来源记录

对应 `specs/004-experience-reuse` 的 R04-T01/T02；不表示阶段 4 或整体目标已完成。

## 用户旅程与实际边界

普通问题只允许请求配置中的隐式技能，且必须说明与当前问题的关系。输入区用 `/技能名` 或目录中的完整身份明确选择，才授予本轮显式许可。技能声明仅显式调用时，配置不能将其放宽为隐式。

选择和正文读取是不同事实：来源卡片只记录宿主真正提供的正文和配套文本，保存技能身份、来源文件、内容 SHA-256、显式/隐式方式。隐式理由标为模型说明，提供内容不等于正确执行、实际采用或获得收益。被拒绝的请求不写成成功调用。

卡片默认收起完整路径和版本，可鼠标或键盘展开，普通文本与现有技能选择标签保持原有流程。失败与停止回执也能保留已经提供的技能来源；授权在本轮结束或取消时关闭。

## 执行约束

- 仅显式技能由宿主判定，不依赖模型遵守提示词。识别 SKILL.md 的 `disable-model-invocation` 与 `agents/openai.yaml` 的 `allow_implicit_invocation: false`。
- 目录/正文/规则在同轮发生变化时拒绝静默读取新内容。下一轮策略指纹变化会重建模型上下文；已经提供技能材料的会话下一轮也重建，防止旧配套材料续用。已有人工可见对话沿用既有有界历史恢复。
- read/grep/find/ls 只在本项目内读取普通文件，不跟随符号链接，不读取受管技能目录；技能文件硬链接别名也不能绕过许可。技能配套文本通过 skill 入口、在同一技能目录内读取并单独记录版本。
- 项目读取上限 2 MiB，搜索输入最多 4 MiB、遍历最多 8000 个入口；截断明确标识。递归读取遵守项目内忽略规则，不能借规则文件链接读取项目外配置。生产 read 继续使用 SDK 的文本分页和图片处理。
- 复用 SDK 已依赖的 ignore 7.0.8，并将其声明为直接依赖；离线更新 lockfile，没有增加另一套忽略规则解析器。正则在只接收筛选文本的独立匹配线程中限时运行，恶意表达式不阻塞桌面主进程。

这些是应用工具边界，不是防御恶意本机进程的操作系统沙箱。内容版本是源字节摘要，不代表独立语义验证。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| `npm test` | 1447 项：1442 通过、5 跳过、0 失败 |
| 相关定向测试 | 77 项通过，覆盖执行许可、声明优先、来源变更、资源范围、链接、忽略规则、图片、恶意正则与来源块模型 |
| `npm run check` | 342 个文件通过 |
| `npm run e2e:desktop:skill-policy` | 真实 Electron/SDK/IPC/SQLite：36 条断言、9 张本轮截图通过 |
| 同一脚本运行当前 macOS 产物 | 36 条断言、9 张产物截图通过，包含配套资源、跨轮撤权及重启恢复 |
| 既有技能输入旅程 | 49 条断言通过 |
| 既有卡片壳/项目/slash/配置 | 60 / 54 / 54 / 48 条断言通过 |

真实模型调用为 0；只使用本机临时 HTTP 协议夹具的固定输出，真实模型理解和经验复用质量不在这些结果之内。数据库、项目和技能均在隔离临时目录，不发送个人技能、观察项目代码或真实凭据。

此前“Enter 无法收起详情”的失败来自 CDP 测试只发送原始键事件、缺少回车字符事件。定位时确认窗口和 summary 都有焦点；补全字符事件后原场景通过，没有给产品加键盘特判。随后重新操作并截图，默认折叠、长中文、长来源路径、完整版本与窄窗口均已打开检查。

## 当前 macOS 产物

`dist-companion/mac-arm64/Owner Companion.app`，Electron 45.2.3 arm64，未签名、未公证。使用已安装的同版 Electron 构建，未关闭 TLS 验证。

app.asar SHA-256：`61182f3a2dbc9768c43125f91a5daaab07b8d627ba623d34d3328c623a1f1640`。

十个关键生产文件与工作区逐字节一致；生产入口、版本和直接依赖配置一致，确认产物内 ignore 为 7.0.8。electron-builder 会规范化 package.json，因此没有宣称它与原文件逐字节相同。核对数据见下方 package-proof.json。

## 证据与后续

- [开发态结果](assets/2026-11-27-skill-policy/development-result.json)
- [当前产物结果](assets/2026-11-27-skill-policy/packaged-result.json)
- [产物字节核对](assets/2026-11-27-skill-policy/package-proof.json)
- [默认折叠](assets/2026-11-27-skill-policy/02-explicit-light.png)、[展开来源](assets/2026-11-27-skill-policy/03-explicit-expanded-light.png)、[详情底部](assets/2026-11-27-skill-policy/04-explicit-expanded-bottom.png)
- [深色](assets/2026-11-27-skill-policy/05-explicit-dark.png)、[窄窗口](assets/2026-11-27-skill-policy/06-narrow-dark.png)、[窄窗口详情底部](assets/2026-11-27-skill-policy/07-narrow-detail-bottom.png)
- [跨轮撤权](assets/2026-11-27-skill-policy/08-grant-revoked.png)、[重启恢复](assets/2026-11-27-skill-policy/09-restarted-audit.png)

Windows 旅程已接入 CI，但未运行。接下来继续 R04-T03 的声明式提炼、严格输出/证据验证，再补齐审核/召回闭环。三真实项目、十二人工场景及新模型范围/预算仍待完成；旧模型额度没有复用。
