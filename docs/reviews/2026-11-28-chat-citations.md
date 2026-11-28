# 文件引用修复：路径与行号显示、代码成员误报

日期：2026-11-28（Asia/Shanghai）。代码基线 75e2730。本轮完成引用解析与显示修复，不代表实际模型语义质量或阶段目标整体通过。

## 用户旅程和先红证据

项目内提问 → 等待正常回答 → 核对「文件引用」中的路径与行号、真实缺失文件 → 深色窄窗口阅读 → 重启恢复同一张引用卡。现有输入、停止、失败恢复及记忆审阅流程不新增操作步骤。

此前真实回答的引用卡出现 [object Object]，并把六个代码成员或被截短的代码成员列成不存在的文件。新测试在原实现上稳定失败：第一个伪引用就耗尽 limit=1，使后面的真实文件无法显示；界面直接 join 结构化对象，没有格式化路径和行号。[先红记录](assets/2026-11-28-chat-citations/red.txt)。

## 修复与边界

- 完整匹配扩展名，不再把长代码成员截成短文件后缀。没有目录的反引号内容，只有实际文件或常见文件后缀才作为文件线索；未知后缀的真实文件仍可引用，带目录的未知后缀文件仍进行缺失核对。该启发式不承诺区分所有恰好具有文件后缀的代码标识。
- 忽略代码成员后再计引用名额；保留项目路径范围、去重、行号、URL 排除和真实缺失提醒。存在性核对区分文件与目录。
- 统一把结构化引用格式化为 path:line，兼容旧字符串；不输出对象占位，也不为零、负数或非整数补行号。新回复的路径与行号随当前流的引用块保存，旧历史不重写。

只读重放先前保存的真实回答，修复后保留一条实际文件引用，错误缺失项从六个降到零，未再请求模型或修改旧记录。[脱敏汇总](assets/2026-11-28-chat-citations/real-replay-summary.json)。原始回答与其它项目材料继续仅留本机。

## 验证

- [定向测试](assets/2026-11-28-chat-citations/focused.txt)：62 项通过；[补充边界](assets/2026-11-28-chat-citations/edge-cases.json)覆盖句末、Windows 分隔符、代码成员链、大小写后缀及 URL。
- [全量测试](assets/2026-11-28-chat-citations/full-tests.txt)：1663 项，1658 通过、5 跳过、0 失败。[语法](assets/2026-11-28-chat-citations/syntax.txt)：382 文件通过。
- 壳/项目/slash/配置回归分别 [60](assets/2026-11-28-chat-citations/card-shell.txt) / [54](assets/2026-11-28-chat-citations/card-projects.txt) / [54](assets/2026-11-28-chat-citations/slash.txt) / [48](assets/2026-11-28-chat-citations/config-box.txt) 项通过。
- 新增 npm run e2e:desktop:chat-citations；[开发态](assets/2026-11-28-chat-citations/desktop/result.json)与[当前 macOS 候选](assets/2026-11-28-chat-citations/packaged-citations/result.json)各 14 项通过，每次仅一次本机协议夹具请求；真实提供商调用为 0。[八步最终流水线](assets/2026-11-28-chat-citations/pipeline.json)全部 exitCode=0。
- Windows 开发态/打包态及证据上传已接入 CI，YAML 解析通过；没有推送或发起 CI，未执行 Windows，不以 macOS 替代。

第一次桌面脚本把消息 citations 列当成当前壳保存引用的入口，但只读数据库证实该流是通过 blocks 保存引用卡。保留[失败日志](assets/2026-11-28-chat-citations/initial-harness-failure/desktop.txt)，将断言改为核对实际引用块；没有为通过脚本修改持久化语义，没有把该次失败当成产品缺陷或通过证据。

## 视觉与当前产物

已实际打开开发态和打包态各三张截图，检查正常窗口、深色 360px、长路径换行和重启恢复。引用卡路径/行号清楚，只有真实缺失文件提醒，无对象占位或横向溢出。当前产物的[正常引用](assets/2026-11-28-chat-citations/packaged-citations/01-file-citations.png)、[深色窄窗口](assets/2026-11-28-chat-citations/packaged-citations/02-dark-narrow-citations.png)、[重启恢复](assets/2026-11-28-chat-citations/packaged-citations/03-restarted-citations.png)均归档。截图与固定回复仅为合成工程夹具，不是人工语义验收。

新候选位于 .verify/chat-citations/macos/mac-arm64/Owner Companion.app，包含上一轮提炼目标修复。ASAR SHA-256 为 368491f153406684d84c6d1ad858b0d5b76960d82375faa1090bab9c3f93cf6d；[213 个生产脚本逐字节匹配](assets/2026-11-28-chat-citations/package-match.json)。环境为 macOS arm64、Node 22、真实 Electron/IPC/SDK/SQLite，未签名、未公证。

为留出构建空间，仅核对摘要后回收较旧 composer-sizing-final 的 macOS/Windows 中间候选，[回收记录](assets/2026-11-28-chat-citations/retired-builds.json)保留。原 b5809f50… 隔日基线摘要不变，既有 thread-reading 恢复候选和持久数据均保留，未重置准备时间。

真实回答中的技术比较字段错误与适用条件元数据问题仍未修复；独立人工语义质量、二十条真实既有知识、跨日/工作日、睡眠及 Windows 门槛均未完成。目标保持 active。README 与发布说明合并至同一日期块，本地提交，不推送。
