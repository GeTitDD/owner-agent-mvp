# 窄窗口输入区高度修复（2026-11-28）

## 用户旅程与实际缺陷

全局空输入 → 从 640px 缩至 360px → 完整看见范围提示与方法入口 → 输入多行中文 → 放宽窗口 → 切换项目/会话 → 选择和取消技能 → 继续各自草稿。只修输入区高度，不缩短既有文案、不改变发送规则或三行高度上限。

初次实际 macOS 候选包中，360px 的 textarea clientHeight=34，而 scrollHeight=54，提示被裁切；实际归档见[尺寸](assets/2026-11-28-composer-sizing/before-metrics.json)、[截图](assets/2026-11-28-composer-sizing/before-dark-360.png)。新实际 Electron 回归在同一断言上失败，保留[原始红灯](assets/2026-11-28-composer-sizing/original-red.json)。

[单变量探针](assets/2026-11-28-composer-sizing/hypothesis-probes.json)确认：原版窗口 resize 事件不改变高度；仅按内容加边框设为 56px 后，clientHeight/scrollHeight 均为 54，CSS 上限没有阻挡。

## 局部修复

输入高度计入边框并保留内部滚动位置；窗口变化和占位文案变化后重新测量。占位文案统一由 syncComposer 设置，移除技能胶囊渲染的提前覆盖，避免短技能提示保留长提示空行。正文、选区、焦点与项目归属不由此重写。

过程中另一条[失败检查](assets/2026-11-28-composer-sizing/skill-height-failure.json)揭示技能切换仍保留 56px；修复占位设置顺序后该检查通过。第一次放宽窗口的检查早于 resize 事件完成，后改为等实际高度收回，保留[早期检查](assets/2026-11-28-composer-sizing/early-shrink-check.json)。

## 最终验证

- [全量回归](assets/2026-11-28-composer-sizing/full-tests.txt)：1660 项，1655 通过、5 跳过、0 失败；[语法](assets/2026-11-28-composer-sizing/syntax.txt)：380 文件。
- 壳 / 项目 / slash / 配置实际回归分别通过 [60](assets/2026-11-28-composer-sizing/card-shell.txt) / [54](assets/2026-11-28-composer-sizing/card-projects.txt) / [54](assets/2026-11-28-composer-sizing/slash.txt) / [48](assets/2026-11-28-composer-sizing/config-box.txt) 条检查。
- 新旅程开发态[31 项](assets/2026-11-28-composer-sizing/development-result.json)，当前 macOS 候选包[31 项](assets/2026-11-28-composer-sizing/packaged-result.json)通过：空态、缩放、三行中文、长草稿上限与内部滚动、选区/焦点、独立项目草稿、技能高亮选择与取消。
- 实际打包旅程首次在 2.5 秒离屏等待条件上超时，但紧接着读取已为正确 54px；包内源码也匹配工作区。保留[超时](assets/2026-11-28-composer-sizing/packaged-timeout.json)。仅给离屏验收加前台焦点模拟和合理布局等待，未改产品来迁就结果；之后[该项重验](assets/2026-11-28-composer-sizing/packaged-recovery.json)通过，原失败[流水线](assets/2026-11-28-composer-sizing/pipeline.json)不覆盖，已完成的其它阶段没有重跑。
- [连续文字输入](assets/2026-11-28-composer-sizing/native-input-verification.json)经 CDP Input.insertText 插入 21 行，光标在文末；末行在[实际截图](assets/2026-11-28-composer-sizing/caret-probe.png)可见。首个探针对“必须滚到含底部 padding 的最后像素”的判断不当：底部差 8px、padding 为 7px，并非末行裁切，原始[指标](assets/2026-11-28-composer-sizing/caret-probe.json)保留。没有据此修改产品；这不代表操作系统中文输入法已验证。

开发态与打包态共六张关键截图均已实际打开检查，覆盖全局深色 360px、长草稿和项目浅色 360px。输入提示和草稿可读，按钮未遮挡，页面无横向溢出。长草稿按原设计内部滚动，不宣称所有行同时可见。

![打包版全局深色窄窗口](assets/2026-11-28-composer-sizing/packaged-01-global-dark-360.png)

![打包版项目浅色窄窗口](assets/2026-11-28-composer-sizing/packaged-03-project-light-360.png)

## 候选产物与覆盖边界

[实际包内容核对](assets/2026-11-28-composer-sizing/package-content-final.json)：新 macOS/Windows 候选各 213 个生产脚本逐字节匹配工作区，均含对应 Monty 目标依赖；Windows 绑定与 worker 的 PE x64 身份正确。

- macOS 候选：`.verify/composer-sizing-final/macos/mac-arm64/Owner Companion.app`；app.asar SHA-256 `d377186c14c16d669cf4aedf7aa277c3311be7a1069baac73b86de91e01f9bef`。
- Windows x64 目录候选：`.verify/composer-sizing-final/windows/win-unpacked`；app.asar SHA-256 `f987c8997e60cb3fedf9f7b933ca1c4bedd4176e56cd4251bb1f285d9431c2bf`。

原 dist-companion macOS 的 b5809f50… 固定隔日验收基线未覆盖。候选未签名、公证或发布；Windows 新旅程已接入开发态/打包态 CI 并核对 YAML，但没有 Windows 实际运行、输入法或视觉结论。新旅程使用独立临时仓库/会话，未发送模型请求；其它回归使用假流或本机固定回复，真实提供商调用总计 0。真实模型新额度仍待答复，整体产品门槛未通过。

## 补录 O10 正常开发提交的自然观察

上一轮修复提交 25e0db6 有[事前计划](assets/2026-11-28-native-platform-fix/O10-plan.json)、[真实动作](assets/2026-11-28-composer-sizing/O10-action.json)、[原观察记录](assets/2026-11-28-composer-sizing/O10-observation.json)和[机器结果](assets/2026-11-28-composer-sizing/O10-machine-result.json)。上海时间 07:30:11.047 完成提交，07:30:47.299 的首个成功计划检查包含精确 SHA，并以快照/历史起始时间绑定；延迟约 36.252 秒。没有手动扫描或重启。

这是机器发现证据，不是界面首次可见或人工验收；O10 整项仍待验收，change_count=2 也不能拆为两项变化。本轮输入区修复没有事前登记为另一个变化，不追加已知变化计数。

本轮按 readme-release-updater 更新 2026-11-28 的唯一最新日期块与完整发布记录，未推送；隔日恢复、真实语义收益、三个工作日和 Windows 门槛保持未完成。
