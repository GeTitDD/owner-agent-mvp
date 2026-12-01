# 使用指南

[项目首页](../README.md) · [当前架构](architecture.md) · [开发与贡献](../.github/CONTRIBUTING.md)

## 启动与模型

安装 Node.js 22（至少 22.13）、npm 与 Git，在仓库根目录执行 `npm ci`、`npm start`。首次启动 Electron 可能下载平台运行时，需要网络。OpenClaw、Cindy、Docker 和 GitHub 令牌只供相应可选功能使用。

在齿轮菜单选择 `provider/model`。应用经 Pi SDK 使用 `~/.pi/agent/` 的模型目录、凭据或服务商环境变量，例如 `DEEPSEEK_API_KEY`；自定义兼容接口由本机 Pi 模型配置提供。应用不会自动读取仓库 `.env`，进程启动后新增的环境变量需重启才能继承。

主模型留空不连接模型，保存配置不代表连接已验证。无模型时仍可浏览本地资料、核对版本及回退。连接失败可用「模型设置」「重试原问题」或「取回问题」，不会清空正在编辑的下一条草稿。

模型请求可能包含问题、选定记忆和必要只读工具结果。本地保存不等于离线推理；人工资料提炼和 Dreaming 的发送范围在预览中确认。详见 [安全策略](../.github/SECURITY.md)。

## 项目与上下文恢复

1. 添加本机目录，或粘贴 GitHub 主页链接、`owner/repository`，先检查链接再关联目录或下载。
2. 下载使用本机 Git 凭据，不覆盖已有目录，不安装依赖或执行项目脚本；添加项目不自动配置记忆同步。
3. 在定位屏逐项目开启自动观察。默认关闭，授权范围为本地分支、最近提交标题、工作区改动标志和文件数；退出应用后停止。
4. 通过 `/线程` 保存目标、选择理由与待判断事项，关联项目、分支和会话。恢复时核对原文与未知项，提交标题不代表任务完成。

采样可能错过瞬时变化，不会自动标记已读。外部会话需单独选择和确认文件；不扫描个人目录，也不自动将正文放入模型上下文。

## 技能、提炼与复用

输入 `/` 搜索内置 pstack 或 Matt Pocock 技能，选中后显示蓝色来源标签，问题单独输入；也可手输 `/技能名 ` 后补问题。同名技能按来源选择，未知名称明确提示。技能不会增加写入、执行或联网工具，长正文的截断会明确说明。

`@@` 用于先选择项目、会话等对象，再选择方法。中文应用命令执行应用操作，第三方技能提供方法指导，无需逐项学习全部命令。

可先用 `/记灵感` 记录经历，再选「用技能提炼」。核对项目、方法、模型和将发送的节选后确认。提炼结果先作为候选推断，审阅原文、范围、条件和例外后再保存；保存或人工确认不等于已通过实际验证。

后续提问按所属范围检索知识。引用卡保留项目、标题、修订与验证状态，可展开来源、打开工作台，并记录采用情况、收益与依据。

## 整理、启用与回退

- `/整理记忆` 勾选材料并核对发送范围；跨项目材料另行选择，后台整理不影响普通对话。
- 比较建议与固定版本原文，修改条件和例外。接受建议不会立即替换原知识或切换活跃记忆。
- 在「启用前检查」逐项核对、填写说明，再明确启用；后续新提问使用新依据，旧回答保留当时引用。
- 查看当前版本与历史，预览要恢复的修订，填理由回退。无模型时仍可本地核对和回退；并行旧表单不能覆盖新决定。

来源变化或失败时先重新核对，草稿应保留。模型结论需要人工复核，尤其是跨项目适用性判断。

## 同步与桌宠

记忆同步单独配置用户自己的私有 GitHub 仓库，不与项目 origin 自动绑定。启用前核对目标、凭据和拟同步内容，冲突交人处理。推理请求和分享、导出、同步有各自确认规则，见安全策略。

公开版不预装桌宠。齿轮 →「外观与桌宠」导入拥有使用权的 `pet.json` 动画包，或将 PNG、SVG、WebP、GIF 放入 `<userData>/mascots/` 后刷新。无资源时直接打开主面板，桌宠窗口隐藏；选择保存后立即生效。

静态图片的文件名作为 id。可用 `mascots/manifest.json` 配置默认项和标签，例如 `{"default":"my-pet","labels":{"my-pet":"我的宠物"}}`。已选资源缺失时回退到可用本机项；全部不可用时隐藏桌宠，不自动联网下载或生成替代形象。

动画包至少包含 `pet.json` 与精灵图：

```json
{
  "id": "my-pet",
  "displayName": "My Pet",
  "spriteVersionNumber": 1,
  "spritesheetPath": "spritesheet.png",
  "frameWidth": 192,
  "frameHeight": 208,
  "columns": 8,
  "rows": 9,
  "states": {"idle": {"row": 0, "frames": 6, "durationMs": 160}}
}
```

v1 默认 8×9，v2 默认 8×11；前九行依次是 idle、running-right、running-left、waving、jumping、failed、waiting、running、review，有效帧数 6/8/8/4/5/8/6/6/6，可通过 `states` 覆盖。额外两行目前不参与状态机。路径不得越出包目录，损坏包被忽略，不执行包内程序。导入不授予使用或再分发权。

## 数据位置与隔离试用

| 数据 | 默认位置 |
| --- | --- |
| Windows 桌面 userData | `%APPDATA%\owner-agent-mvp` |
| macOS 桌面 userData | `~/Library/Application Support/owner-agent-mvp` |
| Linux 桌面 userData | Electron appData 下的 `owner-agent-mvp`；尚未原生验收 |
| 项目与会话 | `<userData>/owner.sqlite`，可由 `OWNER_AGENT_DB` 覆盖 |
| 知识与不可变修订 | `~/.domain-context/index.sqlite`，优先使用 `OWNER_KNOWLEDGE_DB`，其次 `DOMAIN_CONTEXT_DB` |

userData 还保存非密钥配置 `companion.json`、桌宠、导出和本地状态。知识库不随 userData 自动移动；只传 `--user-data-dir` 不能隔离全部数据。

macOS/Linux 的隔离试用示例：

```sh
mkdir -p ../owner-agent-local-demo
OWNER_AGENT_DB="$PWD/../owner-agent-local-demo/owner.sqlite" \
OWNER_KNOWLEDGE_DB="$PWD/../owner-agent-local-demo/knowledge.sqlite" \
npm start -- --user-data-dir="$PWD/../owner-agent-local-demo/data"
```

PowerShell 分别将 `$env:OWNER_AGENT_DB`、`$env:OWNER_KNOWLEDGE_DB` 设为绝对路径，再运行 `npm start -- --user-data-dir=绝对路径`。

## 备份与升级

退出应用后，分别备份实际 userData、项目库、知识库及存在的 SQLite sidecar 文件。仅备份配置文件不够，Pi 凭据需另行安全保存。升级前保留可恢复副本；恢复时退出应用并使用同一时间的完整数据库文件，避免混用。私人备份存放在公开仓库之外。
