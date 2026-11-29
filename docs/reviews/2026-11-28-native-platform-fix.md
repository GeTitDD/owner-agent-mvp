# 目标平台原生依赖打包修复（2026-11-28）

## 实际问题与原因

基于提交 `c65b9e5` 后的工作区交叉构建 Windows x64。最初 electron-builder 返回 0，但实际 app.asar 只包含 monty-darwin-arm64，不含 Windows 包；已用对实际归档内容的断言复现失败。见[初次构建](assets/2026-11-28-native-platform-fix/initial-build-result.json)与[初次内容检查](assets/2026-11-28-native-platform-fix/initial-content-check.json)。不将这份不完整产物交付。

原因：npm 本机安装只选宿主系统的 optionalDependency，electron-builder 没有自动补齐跨平台目标。锁文件中目标包本来存在；不是锁文件遗漏，也不是已安装目标包被 asar 过滤。运行器此前遍历所有平台目录，也可能在多架构 worker 并存时选错。

## 修复范围

- 打包钩子按目标平台/架构选择 Monty 包。缺少时仅获取 lockfile 中固定版本和下载地址的归档，校验 SHA-512；仅解包声明的清单、原生绑定和 worker，不运行包脚本。没有新增依赖。
- 完整校验名称、版本、系统、架构、普通文件后，同文件系统原子发布依赖目录；保留宿主依赖，并行准备只复用完整结果。摘要、身份、文件缺失或不支持目标时中止，不静默退回宿主包。
- 构建与运行时共用目标映射；worker 按实际平台/架构定位，保留显式 MONTY_BIN 覆盖与 asar.unpacked 路径。

实际构建还发现本次新增钩子误用了 PackContext 的目录层级，先用真实参数结构补充失败回归，再改为 packager.info.appDir；[第一次流水线](assets/2026-11-28-native-platform-fix/pipeline.json)保留失败，[后续流水线](assets/2026-11-28-native-platform-fix/recovery-pipeline.json)只继续修正后的准备验证、失败构建和尚未运行的 macOS 构建，没有重跑已完成的全量阶段。

## 已取得证据

- [全量回归](assets/2026-11-28-native-platform-fix/full-tests.txt)：1659 项，1654 通过、5 跳过、0 失败。该次结果在新增钩子回归前取得，不把新用例加入旧全量计数。
- [语法清单](assets/2026-11-28-native-platform-fix/syntax.txt)：379 文件。后续更正的钩子、准备模块及新增回归又分别通过 node --check。
- [初次定向](assets/2026-11-28-native-platform-fix/targeted.txt)：13 项，含真实 worker 的读写、只读、网络/进程限制和时限；[最终准备及钩子定向](assets/2026-11-28-native-platform-fix/hook-and-preparation-final.txt)：10 项全部通过，覆盖真实 tar 提取、摘要/身份/缺文件拒绝、离线复用、并发和精确架构。
- [Windows 构建](assets/2026-11-28-native-platform-fix/windows-build-fixed.txt)与[macOS 构建](assets/2026-11-28-native-platform-fix/macos-build.txt)均退出 0。
- [最终包内容检查](assets/2026-11-28-native-platform-fix/package-content-final.json)：两包各 213 个生产脚本逐字节匹配工作区，运行元数据一致；Windows .node 与 worker 实际为 PE x64（0x8664），都在解包目录存在。
- [macOS 新候选包真实 worker 执行](assets/2026-11-28-native-platform-fix/macos-monty-selftest.json)：真实 Electron 45.2.3、packaged=true、sum(range(101)) 返回 5050。

新候选 Windows app.asar：`9a10486e22bf2020b17fe832288f037faaac1de8e4f85f9b71f6a57607f7b24e`。目录：`.verify/native-platform-fix/windows/win-unpacked`。

新候选 macOS app.asar：`6b1756fdccf0e6a2e27c324a5284e7cc974ba360236725b6fb8a349e1442b386`。目录：`.verify/native-platform-fix/macos/mac-arm64`。

原 dist-companion macOS 产物摘要仍为 b5809f50defe401465e3695cd2df514f0f326029b47a48000c88ad4d5db6d074，未覆盖隔日恢复的固定基线。

## 实际界面与未覆盖项

新 macOS 候选包使用隔离数据库和空模型配置实际启动：输入可用、无 renderer exception；浅色和深色 360px 截图均已打开检查。浅色启动布局正常；深色窄窗口的全局长占位文案出现部分裁切迹象，作为后续独立界面问题复核，本轮不宣称全面视觉通过。

![新包浅色启动](assets/2026-11-28-native-platform-fix/packaged-startup-light.png)

![新包深色窄窗口，长占位文案待复核](assets/2026-11-28-native-platform-fix/packaged-startup-dark-narrow.png)

Windows 仅完成跨构建、内容及机器类型检查，没有 Windows 运行、原生选择器、交互或视觉结果，也未生成 portable 分发包。两个候选均未签名/公证。阶段 2–6 平台门槛与人类质量门槛继续未完成；没有真实模型请求或对外发布。

## 真实观察事前登记

正常开发提交发生前已登记 O10，保留[事前计划](assets/2026-11-28-native-platform-fix/O10-plan.json)。本提交完成后才核对已有观察器能否自然发现；当前文档不预填提交 SHA、发现时刻、界面可见时间或人工结论，不将本次候选构建拆成多个已知变化。

本轮具有用户可见影响，已按 readme-release-updater 在 2026-11-28 唯一日期块更新 README 与完整发布说明。没有推送。
