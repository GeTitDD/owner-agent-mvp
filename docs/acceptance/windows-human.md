# Windows 同旅程验收执行单

对应路线图目标平台门槛及 R05/R06-T06。当前未验收。本机 Darwin、macOS 产物及已存在的 Windows CI 配置不能证明 Windows 已运行通过；wine 也不能替代 Windows 真机或目标打包环境。

## 开始前记录

- 实际 Windows 版本/架构/机器或目标运行环境：未提供。
- 待验代码提交及产物摘要：11 月 28 日新增 Windows x64 目录候选，见下方记录；Windows 运行未执行，原 macOS 已验基线仍为 58a04c9。
- 测试使用临时项目/独立应用数据还是选定真实项目：待说明；真实数据不自动复制至 CI。
- 原生目录/文件选择器、路径空格与中文、权限、窗口/托盘、重启行为分别记录。不要把选择器替身算作原生操作通过。

## 执行顺序与证据

使用当前代码对应的 Windows 构建，按 .github/workflows/ci.yml 的同一旅程执行。工程旅程包括观察、线程/单文件外部来源、技能、提炼/复用/反馈、整理、活跃记忆启用/回退。每项记录命令、退出结果、实际截图、产物摘要及替代边界，不沿用另一个平台或旧提交的通过结果。

当前活跃记忆完整旅程入口：

```powershell
npm run e2e:desktop:memory-activation
$env:OWNER_AGENT_PACKAGED_EXECUTABLE = Join-Path $pwd "dist-companion/win-unpacked/Owner Companion.exe"
$env:SHOTS_DIR = ".verify/memory-activation-packaged"
npm run e2e:desktop:memory-activation
```

上述命令在已有正确依赖和对应 Windows 产物后使用；文件名和路径实际存在再执行。真实模型调用不属于此自动化旅程，不需上传现有凭据。进入真实人工质量验收仍需独立来源与模型预算确认。

| 项目 | Windows 开发态 | 当前 Windows 产物 | 原生人工操作 / 限制 |
| --- | --- | --- | --- |
| 添加项目与中文/空格路径、选择器取消/重试 | 未执行 | 未执行 | 未执行 |
| 观察状态、分钟变化、暂停与恢复、目录失败 | 未执行 | 未执行 | 未执行 |
| 两线程恢复及单文件外部来源读取/停止 | 未执行 | 未执行 | 未执行 |
| 技能来源/显隐调用、提炼到引用与采用反馈 | 未执行 | 未执行 | 未执行 |
| 后台整理、来源比较、停止/重启/草稿 | 未执行 | 未执行 | 未执行 |
| 启用、新问题、回退、后续问题与本地故障恢复 | 未执行 | 未执行 | 未执行 |
| 深色、窄窗口、托盘、键盘与原生选择器 | 未执行 | 未执行 | 未执行 |

截至本次只读核对，本地分支领先其远端 18 个提交，针对该分支的 gh run list 返回空；没有为触发 Windows 验收自动推送或操作远端。该快照不是永久保证，实际执行前重新核对当前提交与运行身份。

## 2026-11-28 Windows x64 目录候选（尚未运行）

[目标依赖修复与构建证据](../reviews/2026-11-28-native-platform-fix.md) 已取得 macOS 交叉构建的 Windows x64 目录，包含正确平台的 Monty 原生绑定与 worker；源码一致性和 PE x64 身份已核对。这不等于 Windows 程序已启动或通过视觉验收，也不是 portable 分发包。候选保存在 `.verify/native-platform-fix/windows/win-unpacked`，复制到目标环境时必须携带整个目录及 resources，不得只取 exe。之后仍按上方旅程与当前候选真实摘要执行，原生选择器与人工体验保持未验收。

- 同日追加输入框高度修复候选：`.verify/composer-sizing-final/windows/win-unpacked`，源码与目标原生组件已核对；macOS 同旅程 31 项通过，Windows 开发态/打包态旅程已接 CI，实际运行仍未验收。[最新候选及截图证据](../reviews/2026-11-28-composer-sizing.md)。此前候选保留为历史产物，不用旧摘要冒充新版。

- 同日追加长来源阅读恢复候选：`.verify/thread-reading-final/windows/win-unpacked`；源码与目标组件核对完成，Windows 实际运行仍待验收。[最新阅读修复与包身份](../reviews/2026-11-28-thread-reading.md)。
