# 部署、数据与备份

## 源码运行

需要 Node.js ≥ 22.13、npm 和 Git。推荐 Node.js 22（`.nvmrc`）；Electron 安装会下载平台运行时，首次安装需要网络。

```sh
git clone https://github.com/GeTitDD/owner-agent-mvp.git
cd owner-agent-mvp
npm ci
npm start
```

`npm run desktop` 与 `npm start` 等价。无需先启动 OpenClaw、Cindy、Docker 或配置 GitHub 令牌；它们只供相应可选功能使用。无模型仍可使用本地浏览、配置与版本回退。

## 模型

应用经 Pi SDK 读取 `~/.pi/agent/` 的凭据与模型目录，也使用服务商环境变量（例如 `DEEPSEEK_API_KEY`）。自定义兼容接口通过本机 Pi 模型配置提供；应用不自动读取仓库 `.env`，不要把密钥写进项目文件。齿轮中选择 `provider/model`，本次进程启动前设置的环境变量才会被继承。

问题、选定上下文与必要只读工具结果可能发送给该服务商。提炼与整理预览需确认材料范围；费用与数据处理由所选服务商决定。诊断请只提交脱敏后的状态和错误信息。

## 数据位置

桌面 userData 默认：

| 平台 | 路径 |
| --- | --- |
| Windows | `%APPDATA%\owner-agent-mvp` |
| macOS | `~/Library/Application Support/owner-agent-mvp` |
| Linux | Electron appData 下的 `owner-agent-mvp`（尚未做原生验收） |

其中包括 `owner.sqlite`（项目与会话）、`companion.json`（非密钥配置）、`mascots/`（本机资源）、导出与本地状态。项目库可由 `OWNER_AGENT_DB` 覆盖。

知识库默认是 **`~/.domain-context/index.sqlite`**，优先采用 `OWNER_KNOWLEDGE_DB`，其次 `DOMAIN_CONTEXT_DB`。它不随 userData 自动移动。只指定 `--user-data-dir` 不能隔离知识库。

例如在 macOS/Linux 创建完全隔离的试用数据（目录选在仓库之外）：

```sh
mkdir -p ../owner-agent-local-demo
OWNER_AGENT_DB="$PWD/../owner-agent-local-demo/owner.sqlite" \
OWNER_KNOWLEDGE_DB="$PWD/../owner-agent-local-demo/knowledge.sqlite" \
npm start -- --user-data-dir="$PWD/../owner-agent-local-demo/data"
```

Windows PowerShell 分别设置 `$env:OWNER_AGENT_DB`、`$env:OWNER_KNOWLEDGE_DB` 为绝对路径，再运行 `npm start -- --user-data-dir=绝对路径`。

## 备份和升级

退出应用后，分别备份实际 userData、项目库和知识库及其存在的 SQLite sidecar 文件。不要仅备份 `companion.json`；不要把数据备份放进公开仓库。Pi 凭据另行安全保存。升级前保留可恢复副本，失败时退出应用再整体恢复同一份数据，避免混用不同时间的数据库文件。

## 打包

```sh
npm run desktop:dir
npm run desktop:pack
```

现有脚本面向 Windows x64，产物在被忽略的 `dist-companion/`。其他目标可用 `npx electron-builder --mac dir` 等显式指定；跨平台构建不等于目标平台已运行验收。Monty 原生组件由 `beforePack` 校验准备，不能随意删除可选平台依赖。打包后须确认 LICENSE、NOTICE、第三方声明及资源许可存在。

本项目不配置 GitHub CI。发布前在本机执行 [开发检查](DEVELOPMENT.md)，只发布实际验收过的目标，并说明未覆盖项。
