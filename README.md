# Owner Companion

[English](README.en.md) · [使用指南](docs/USAGE.md) · [开发指南](docs/DEVELOPMENT.md) · [路线图](docs/ROADMAP.md)

面向多项目并行研发的本地桌面助手：恢复上下文、提炼经验、复用已审阅知识，在后台整理记忆，并能核对和回退。

**Beta · Node.js ≥ 22.13 · Electron · 自有代码 MIT**

<img src="docs/assets/showcase/01-conversation.png" width="440" alt="Owner Companion 单入口卡片与来源引用">

## 主要能力

- 从本机目录或 GitHub 链接添加项目；下载不执行项目安装、构建或脚本。
- 按项目明确开启只读 Git 观察，查看变化与研发线程的恢复简报，区分事实和未知项。
- `/` 选择技能并高亮来源，`@@` 指认对象。自带固定版本 pstack 53 项、Matt Pocock 39 项技能，无需扫描个人目录。
- 提炼经验后审阅适用范围、条件、例外和证据，再保存为知识；回答保留引用修订，可记录复用反馈。
- `/整理记忆` 在后台提出整合建议。接受建议、启用新版本、回退是不同动作，旧原文与操作历史保留。

观察层只读，单独的写入动作按目的地确认。配置模型后，问题、选定上下文及所需只读工具结果可能发送给模型服务商；本地保存不等于离线推理。详见 [安全边界](SECURITY.md)。

## 源码启动

安装 Node.js 22（至少 22.13）与 Git：

```sh
git clone https://github.com/GeTitDD/owner_Pi.git
cd owner_Pi
npm ci
npm start
```

首次启动在齿轮配置中选择 `provider/model`；凭据使用 Pi 配置或服务商环境变量。未配置模型时明确提示，仍可本地浏览与回退。数据路径、隔离启动及构建方法见 [部署指南](docs/DEPLOYMENT.md)。

源码应用在 macOS 与 Windows 使用，已有 Windows 打包配置。macOS 验收不代表 Windows 已验收；当前按 beta 使用，不承诺全平台发布包。

## 开发与贡献

```sh
npm test
npm run check
npm run check:repo
```

界面改动必须实际操作并查看本次截图。检查在本机执行，不依赖 GitHub CI。历史验收、实验数据、构建产物、凭据与授权不明确的资源保存在本机，不进入公开目录。

阅读 [贡献指南](CONTRIBUTING.md)、[文档导航](docs/README.md)、[架构](docs/ARCHITECTURE.md)、[领域术语](GLOSSARY.md) 与 [行为准则](CODE_OF_CONDUCT.md)。

## 最新更新

### 2026-12-01

- GitHub 项目首页默认展示中文介绍，英文说明可从顶部切换。

- 自有代码与文档改为 MIT，补齐第三方许可与分发说明；第三方技能及美术继续使用原许可证。
- 公开版本不预装桌宠美术，Cindy 模板与 50 个 Petdex 包均移出公开分发；本机自定义导入与动画播放继续可用，无资源时直接打开主面板。
- 精简公开目录：历史验收、截图、原型及开发计划保存在本机归档，保留现行使用、开发、架构、决策与更新记录。
- 移除未使用的根级 Mermaid 依赖与失效的旧验收入口，新增仓库卫生检查和可复现的源码启动说明；不依赖 GitHub CI。

[完整更新记录](docs/releases/release-notes.md)

## 许可

自有代码与文档采用 [MIT](LICENSE)，允许商用。第三方技能保留 MIT 声明，Cindy 相关派生设计保留 Apache-2.0 声明，Wikipe-tan 图标及派生图片采用 CC BY-SA 3.0；详见 [第三方许可](docs/THIRD_PARTY_NOTICES.md)。公开版本不预装桌宠美术；用户可继续导入拥有使用权的静态或动画包。用户资源不因导入而获得本项目 MIT 授权。
