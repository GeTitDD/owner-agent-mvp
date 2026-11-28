# 从会话引用进入知识工作台并通过界面更正

日期：2026-11-28（Asia/Shanghai），代码起点 abfb297。本轮使用隔离合成资料与本机模型/Gateway 协议夹具，不读取新增真实项目材料，不计真人语义验收。真实提供商生成调用 0 次。

## 用户路径与修复

上一轮确认了更正后的缓存与历史请求，但更正使用的是存储 CAS 接口。本轮改用真实 Electron 窗口、可见按钮和 HTML 表单验证完整路径。

原先知识工作台与 Gateway 共用窗口实例，Gateway 已打开时只会把它聚焦；会话引用也没有可见的知识定位入口。现在知识工作台使用独立本机窗口，托盘提供相应入口；本轮引用卡单条直接定位、多条先选择。定位沿用已落库的会话/项目/轮次/知识身份，核对引用修订存在及存储摘要完整，不按标题推测，也不把打开视为人工确认或采用反馈。

页面分别显示原会话引用与本页载入的编辑版本。草稿保护覆盖重新定位、新建、切换知识、字段无效及并行旧表单保存失败；明确「撤销本次编辑」仅恢复本页载入内容，不创建修订。较早异步读取不能覆盖较新的新建意图。定位函数失败不会清空页面已加载状态或在重试时刷新草稿。独立工作台表单不承诺刷新/关闭后恢复。

既有决策正文修订保持决策类型与生效状态，界面将生效状态和验证元数据分开说明。保存新修订后回原会话提问，检查实际 SDK 出站请求含新正文且不含旧正文、旧依据回答或其它项目同名知识；旧回答与历史修订保留。此检查是版本和归属一致性，不证明生成内容正确。

## 负例与证据边界

- `window-red-final.txt` 记录旧窗口路由失败；`window-probe.json` 是后续绿色结果，不能当作红色 JSON。
- `entry-red.txt` 记录旧应用缺少引用入口。
- `retry-red.txt` 记录首次实现误把定位异常视为页面加载失败、导致重试刷新草稿的缺陷，已修复。
- 中间测试曾因广义问题匹配两条知识而出现选择卡，测试错误地预期直接打开；收窄单条用例问题，并保留独立多条选择验收。这是测试夹具修正，不修改正式语义标签。
- Gateway、并行连接和导航失败均为隔离夹具；没有访问用户实际 Gateway。原生托盘菜单点击未自动化，入口定位通过实际会话按钮验证。

[开发态结果](assets/2026-11-28-knowledge-workbench-navigation/development-final/result.json)、[原有闭环回归](assets/2026-11-28-knowledge-workbench-navigation/closed-loop-regression/result.json)、[最终全量日志](assets/2026-11-28-knowledge-workbench-navigation/full-tests.txt)、[语法检查](assets/2026-11-28-knowledge-workbench-navigation/syntax.txt)及 [CI 接线](assets/2026-11-28-knowledge-workbench-navigation/ci-wiring.json)。

- 首次打包旅程在决策保存后过早检查：旧的成功提示仍可见，测试未等待本次请求。保留[失败截图与日志](assets/2026-11-28-knowledge-workbench-navigation/packaged-first-failure/result.json)及[诊断](assets/2026-11-28-knowledge-workbench-navigation/save-wait-diagnosis.json)，随后只读检查隔离库已为 r2、decision、active 且正文正确；将测试等待改为当前决策页 REV 2 与保存正文，保留全部状态/内容断言，生产代码未改。

## 验收结果

相关存储/引用/审阅/缓存回归 31 项通过；最终全量 1691 项，1686 通过、5 跳过、0 失败，391 个文件语法通过。原提炼到采用反馈闭环开发态 62 条断言通过。原始日志保留本机，仓库副本仅清理行尾空白。

开发态真实应用闭环 49 条断言、4 个环回模型协议请求通过，覆盖单条定位、多条选择、两个项目同名知识、草稿、并行冲突、实际保存与再提问、决策及页面离开后的重定位。已打开检查开发态深色 800 宽工作台与 360 宽会话截图，无横向溢出；决策类型/状态和修订说明可读。

[打包态结果](assets/2026-11-28-knowledge-workbench-navigation/packaged/result.json)同样 49 条断言、4 个环回请求通过。已实际打开检查打包版决策页与深色 360 宽会话截图；修订提示、生效状态与表单可读，无横向溢出。[产物核对](assets/2026-11-28-knowledge-workbench-navigation/package-match.json)共 218 个 src/desktop/web 生产脚本与工作区一致（包含本轮 Web 编辑页），ASAR SHA-256 `5e7a8f0650d3b6d48bf8b997521c3c07fb677c71f413777d8981779309c174d8`。候选为 `.verify/knowledge-navigation/macos/mac-arm64/Owner Companion.app`，未签名、未公证，原固定人工/恢复基线摘要不变。首次默认构建在下载进度 100% 后仍等待外部连接，约三分多钟后主动终止，原日志保留；改用本机已核对的 Electron 45.2.3 / arm64 发行目录完成构建，没有改动项目默认构建配置。

Windows 的开发态与打包态同一旅程已接入 CI，YAML 解析通过，但尚未执行。未推送、创建 PR 或发布；待确认的旧推送范围不包含本轮代码。三工作日、隔日真人恢复、独立语义标签、二十条真实既有知识、实际采用收益及 Windows 门槛继续保留，持续目标 active。
