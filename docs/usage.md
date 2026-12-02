# 使用指南

[项目首页](../README.md) · [当前架构](architecture.md) · [开发与贡献](../.github/CONTRIBUTING.md)

## 启动与模型

安装 Node.js 22（至少 22.13）、npm 与 Git，在仓库根目录执行 `npm run setup`、`npm start`。安装步骤会显示依赖和运行组件进度；完成后启动不再暗中下载。OpenClaw、Cindy、Docker 和 GitHub 令牌只供相应可选功能使用。

## 模型配置

Pi SDK 和本地模型目录随应用提供，不需要先安装或登录 Pi 命令行。标准服务商可以使用其环境变量，在同一终端设置后再运行 `npm start`；例如 DeepSeek 使用 `DEEPSEEK_API_KEY`。Windows PowerShell 的设置方式为 `$env:DEEPSEEK_API_KEY='你的服务商密钥'`，macOS/Linux 为 `export DEEPSEEK_API_KEY='你的服务商密钥'`。点击欢迎页「连接一个模型」，或打开齿轮，在目录中选择凭据已就绪的模型。点击「测试连接」明确发送固定短句，成功后保存，再发送问题。

在齿轮菜单选择 `provider/model`。应用经 Pi SDK 使用 `~/.pi/agent/` 的模型目录、凭据或服务商环境变量，例如 `DEEPSEEK_API_KEY`；自定义兼容接口由本机 Pi 模型配置提供。应用不会自动读取仓库 `.env`，进程启动后新增的环境变量需重启才能继承。

主模型留空不连接模型，保存配置不代表连接已验证。测试可能产生少量费用，只发送固定短句，不带项目、历史、技能或记忆；测试本身不保存模型选择，也不创建对话。可取消；15 秒未完成会提示超时，支持重试。测试结果只代表本次收到回复，不代表回答质量；重新打开设置需重新测试。无模型时仍可浏览本地资料、核对版本及回退。连接失败可用「模型设置」「重试原问题」或「取回问题」，不会清空正在编辑的下一条草稿。

模型请求可能包含问题、选定记忆和必要只读工具结果。本地保存不等于离线推理；人工资料提炼和 Dreaming 的发送范围在预览中确认。详见 [安全策略](../.github/SECURITY.md)。

### 自定义兼容接口

只有自定义地址或模型未在目录中时，才需要编辑本机 `~/.pi/agent/models.json`。以下为支持 OpenAI Chat Completions 协议的配置示例；将地址与模型 id 替换为服务商实际提供的值：

```json
{
  "providers": {
    "my-provider": {
      "baseUrl": "https://your-provider.example/v1",
      "api": "openai-completions",
      "apiKey": "$MODEL_API_KEY",
      "models": [{
        "id": "your-model-id", "name": "My model", "reasoning": false,
        "input": ["text"], "contextWindow": 32000, "maxTokens": 1024,
        "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}
      }]
    }
  }
}
```

`apiKey` 中的 `$MODEL_API_KEY` 表示读取环境变量，不是字面密钥。启动前设置该变量，然后在齿轮中刷新目录、选择 `my-provider/your-model-id` 并保存。窗口大小、输出上限和协议类型应按实际模型修改；示例费用为零只表示目录元数据，不代表服务商免费。配置文件保存在个人目录，不能放进公开仓库。

## 安装与启动故障

`npm run setup` 检查 Node.js、平台和 Git，安装锁定依赖，再下载并校验 Electron。默认从 GitHub 官方地址下载；进度会持续输出，失败自动重试一次。Ctrl+C 取消后可重新执行，已完成的依赖阶段不重复安装；未完成的下载可能重新开始，完整下载缓存会复用。不要同时运行安装和应用。

```sh
npm run setup -- --check          # 只读检查，未就绪返回非零退出码
npm run setup                    # 重试或完成安装
npm run setup -- --source=mirror # GitHub 受限时显式使用 npmmirror
npm start
```

镜像命令在 macOS、Linux 和 PowerShell 格式相同。npmmirror 是第三方来源，下载仍校验锁定 Electron 包自带的摘要；不会改变 npm 注册表或模型服务地址。`--retries=0|1|2` 可调整本次下载重试次数。安装恢复按阶段进行，不承诺中断字节的断点续传。Windows 原生运行仍需目标平台验收。

`npm start` 检查运行组件，缺失时给出安装命令，避免把漫长下载藏在启动里。开发者仍可使用 `npm ci`，但首次打开前应运行 `npm run setup` 完成组件准备。

浅克隆不带完整历史，日常运行不依赖旧提交；需要历史时运行 `git fetch --unshallow`。部分 npm 镜像不支持审计端点，可用 `npm audit --omit=dev --registry=https://registry.npmjs.org` 单独核对运行依赖，不要直接使用强制修复。

## 项目与上下文恢复

1. 添加本机目录，或粘贴 GitHub 主页链接、`owner/repository`，先检查链接再关联目录或下载。
2. 下载使用本机 Git 凭据，不覆盖已有目录，不安装依赖或执行项目脚本；添加项目不自动配置记忆同步。
3. 在定位屏逐项目开启自动观察。默认关闭，授权范围为本地分支、最近提交标题、工作区改动标志和文件数；退出应用后停止。
4. 通过 `/线程` 保存目标、选择理由与待判断事项，关联项目、分支和会话。恢复时核对原文与未知项，提交标题不代表任务完成。

采样可能错过瞬时变化，不会自动标记已读。外部会话需单独选择和确认文件；不扫描个人目录，也不自动将正文放入模型上下文。

## 技能、提炼与复用

输入 `/` 搜索内置 pstack 或 Matt Pocock 技能，选中后显示蓝色来源标签，可直接点击发送或按回车启动，补充问题为可选；也可手输 `/技能名 ` 后补问题。同名技能按来源选择，未知名称明确提示。未补充要求时按当前项目或会话上下文开始，缺少必要信息时由 Agent 先澄清。选择技能本身不自动请求模型，仍需发送；清除技能后空输入不可发送。显式选择后优先按技能的方法和输出结构作答。应用提供子 Agent，技能可分派探索和解释任务；子任务继承当前项目、模型、父轮技能许可和执行授权检查，不能递归，也不会加载外部代理配置。命令、文本编辑、网页和 MCP 在执行前请求宿主授权；缺少依赖、未配置来源或拒绝授权时必须说明未完成的具体步骤，不能将建议或已读正文称为完整执行。长正文截断会明确说明。宿主的“已提供正文”记录不等于完整执行或效果验证；追问保留历史选择和提供事实，不自动重新授权历史技能。无需手输内部 `/skill:` 形式。

普通回复默认只显示正文；技能、引用、记忆和子任务记录合并在「查看过程与依据」中，点击展开核对。确认、提问和失败恢复操作保持直接可见。子 Agent 运行时默认只显示一行任务数量与状态摘要，展开后查看各项活动；点击进度卡「停止本轮」保留当前输入草稿并取消本轮所有未完成子任务；输入框为空时底部「停止」也可使用。最终结果保存在原会话，可展开核对，切换会话不改变结果落点。一项并行任务失败时保留其它结果；成功结束不代表结论已验证。子任务会增加模型请求与服务费用，使用当前主模型，无需另配子 Agent 模型。退出应用会终止运行；任务进度不支持退出后自动续跑，最终记录随本轮回复保存。

`@@` 用于先选择项目、会话等对象，再选择方法。中文应用命令执行应用操作，第三方技能提供方法指导，无需逐项学习全部命令。

可先用 `/记灵感` 记录经历，再选「用技能提炼」。核对项目、方法、模型和将发送的节选后确认。提炼结果先作为候选推断，审阅原文、范围、条件和例外后再保存；保存或人工确认不等于已通过实际验证。

后续提问按所属范围检索知识。引用卡保留项目、标题、修订与验证状态，可展开来源、打开工作台，并记录采用情况、收益与依据。

### 技能执行与授权

技能菜单显示所需能力：how 需要项目读取、子 Agent 和命令验证；why 需要 Git/GitHub 及已配置 MCP 取证；tdd 需要文本编辑与测试命令；bro 使用上一条完整回答。其他技能显示“执行条件待核对”，可载入不代表全部依赖已配置或全部步骤已验收。

执行过程中会出现明确授权请求，可拒绝、允许一次，或在支持时记住本会话范围：

- 文本创建/编辑：限当前项目普通文本，等待确认时文件变化会拒绝覆盖，不支持删除、项目外文件、链接、凭据或技能原文。
- 命令：显示完整命令与工作目录。**命令以本机用户权限执行，工作目录不是沙箱**，可能读取项目外文件、修改/删除内容或联网；记住只覆盖完全相同的命令，换命令重新确认。可执行 git/gh 和项目测试；相应工具、凭据和依赖需本机具备。
- 网页：显示 GET 地址，记住仅覆盖该 origin，不自动跟随重定向。
- MCP：连接前确认服务器；工具调用逐次确认具体参数，不因声明只读而省略。没有服务器时明确返回未配置，不能声称已查询。

授权仅绑定当前会话、项目与本次应用进程，设置中可点击「撤销当前会话执行授权」。停止回答会取消待授权和正在执行的操作；子任务中的同类动作使用同一确认流程。观察员的后台 Git 采样仍只读，不因聊天执行授权自动获得写入权限。执行记录收在「查看过程与依据」中；运行退出码、失败和未完成步骤须在回答里据实说明。

MCP 可选配置位于 `~/.pi/agent/mcp.json`（自定义 Pi 目录时随目录变化）。应用不扫描项目 MCP 配置，支持以下形状；修改后下一次连接读取新配置：

```json
{
  "mcpServers": {
    "my-server": {"command": "node", "args": ["/absolute/path/server.mjs"], "env": {"SERVICE_TOKEN": "$SERVICE_TOKEN"}},
    "remote": {"url": "https://your-service.example/mcp", "headers": {"Authorization": "$MCP_AUTH_HEADER"}}
  }
}
```

stdio 服务是本机程序，只连接你信任的服务。环境变量仅来自配置显式项，`$NAME` 从启动环境读取；凭据不进仓库、不在聊天中输入。当前不自动发起 OAuth 登录；需要 OAuth 的服务仍需先完成其认证配置。why 的未连接证据类别必须标为来源缺口。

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
