# Owner Companion

[English](README.en.md) · [使用指南](docs/usage.md) · [开发指南](.github/CONTRIBUTING.md) · [架构](docs/architecture.md)

面向多项目并行研发的本地桌面助手：恢复上下文、提炼经验、复用已审阅知识，在后台整理记忆，并能核对和回退。

**Beta · Node.js ≥ 22.13 · Electron · 自有代码 MIT**

<img src="docs/assets/overview.png" width="440" alt="Owner Companion 单入口卡片与来源引用">

## 主要能力

- 从本机目录或 GitHub 链接添加项目；下载不执行项目安装、构建或脚本。
- 按项目明确开启只读 Git 观察，查看变化与研发线程的恢复简报，区分事实和未知项。
- `/` 选择技能并高亮来源，`@@` 指认对象。自带固定版本 pstack 53 项、Matt Pocock 39 项技能，无需扫描个人目录。
- 提炼经验后审阅适用范围、条件、例外和证据，再保存为知识；回答保留引用修订，可记录复用反馈。
- `/整理记忆` 在后台提出整合建议。接受建议、启用新版本、回退是不同动作，旧原文与操作历史保留。

观察层只读，单独的写入动作按目的地确认。配置模型后，问题、选定上下文及所需只读工具结果可能发送给模型服务商；本地保存不等于离线推理。详见 [安全边界](.github/SECURITY.md)。

## 源码启动

安装 Node.js 22（至少 22.13）与 Git：

```sh
git clone --depth 1 https://github.com/GeTitDD/owner_Pi.git
cd owner_Pi
npm run setup
npm start
```

浅克隆只下载当前版本，适合快速试用；需要完整提交历史时去掉 `--depth 1`。`setup` 会检查环境、安装锁定依赖并显示 Electron 下载进度；中断后可重跑继续。默认从 GitHub 下载，受限时明确选择 `npm run setup -- --source=mirror`；详细恢复方法见 [使用指南](docs/usage.md#安装与启动故障)。

### 首次连接模型

不需要另行安装 Pi 命令行。应用自带 Pi SDK 和模型目录；以 DeepSeek 为例，在启动应用的终端中提供服务商密钥：

```sh
# macOS / Linux
export DEEPSEEK_API_KEY='你的服务商密钥'
npm start
```

```powershell
# Windows PowerShell
$env:DEEPSEEK_API_KEY='你的服务商密钥'
npm start
```

点击首次欢迎中的「连接一个模型」，或在齿轮菜单选择对应的 `deepseek/…` 模型。点击「测试连接」确认发送固定短请求，成功后保存，再发送问题。测试可能产生少量服务费用，不发送项目、会话或记忆，也不替你保存选择。其他服务商或自定义兼容地址见 [模型配置](docs/usage.md#模型配置)。未配置模型时明确提示，仍可本地浏览与回退；密钥不要写入仓库文件。

数据位置与隔离试用见 [使用指南](docs/usage.md#数据位置与隔离试用)，打包方法见 [贡献指南](.github/CONTRIBUTING.md#构建和目录)。

源码应用在 macOS 与 Windows 使用，已有 Windows 打包配置。macOS 验收不代表 Windows 已验收；当前按 beta 使用，不承诺全平台发布包。

## 开发与贡献

```sh
npm test
npm run check
npm run check:repo
```

界面改动必须实际操作并查看本次截图。检查在本机执行，不依赖 GitHub CI。历史验收、实验数据、构建产物、凭据与授权不明确的资源保存在本机，不进入公开目录。

开发约定见 [贡献指南](.github/CONTRIBUTING.md)，当前约束和术语见 [架构](docs/architecture.md)，社区规则见 [行为准则](.github/CODE_OF_CONDUCT.md)。

## 目录

| 位置 | 用途 |
| --- | --- |
| `desktop/`、`src/`、`web/` | 桌面界面、业务规则和可选工作台 |
| `resources/`、`domains/` | 固定版本技能、领域声明与第三方许可 |
| `bin/`、`adapters/`、`examples/` | 命令行、Pi 接入与可运行示例 |
| `integrations/`、`plugins/` | 独立安装的可选扩展，各有就近说明 |
| `tests/`、`scripts/` | 测试、构建和本机验收 |
| `docs/`、`.github/` | 两份当前指南，以及贡献、安全、社区入口 |

## 后续重点

继续验证长期多仓库观察、隔日上下文恢复和真实经验复用效果；补齐 Windows 原生运行验收，并改善键盘、长中文、窄窗口及失败恢复体验。不以自动测试代替模型语义质量或目标平台验收。

## 最新更新

### 2026-12-01

- 选中技能后无需补充文字，可直接点击发送或按回车启动；补充要求为可选，清除技能后空输入仍不可发送。

- 修复显式技能被默认摘要格式覆盖、续聊丢失调用事实的问题；技能所需工具不可用时说明可完成与未完成部分，不要求改输内部命令。

- 新增 `npm run setup`：环境检查、下载进度、重试恢复和可选镜像；首次欢迎直达模型设置，支持固定短请求测试连接、取消和失败恢复。
- 快速启动默认浅克隆，补齐首次模型配置、运行组件下载失败后的恢复说明，并修复运行依赖的已知 Windows 命令注入风险。
- 使用步骤与架构说明各维护一份，历史设计退出当前文档，开发和社区入口集中整理。
- GitHub 项目首页默认展示中文介绍，英文说明可从顶部切换。
- 自有代码与文档改为 MIT，补齐第三方许可与分发说明；第三方技能及美术继续使用原许可证。
- 公开版本不预装桌宠美术，Cindy 模板与 50 个 Petdex 包均移出公开分发；本机自定义导入与动画播放继续可用，无资源时直接打开主面板。
- 精简公开目录：历史验收、截图、原型及开发计划保存在本机归档，保留现行使用、开发、架构、决策与更新记录。
- 移除未使用的根级 Mermaid 依赖与失效的旧验收入口，新增仓库卫生检查和可复现的源码启动说明；不依赖 GitHub CI。

[完整更新记录](CHANGELOG.md)

## 许可

自有代码与文档采用 [MIT](LICENSE)，允许商用。第三方技能保留 MIT 声明，Cindy 相关派生设计保留 Apache-2.0 声明，Wikipe-tan 图标及派生图片采用 CC BY-SA 3.0；详见 [第三方许可](resources/licenses/THIRD_PARTY_NOTICES.md)。公开版本不预装桌宠美术；用户可继续导入拥有使用权的静态或动画包。用户资源不因导入而获得本项目 MIT 授权。
