# 长来源阅读位置恢复修复（2026-11-28）

## 从真实准备中发现的失败

为 H04 选择本项目真实的窄窗修复交付记录，在持久化隔日验收配置中新建独立线程和会话；历史请求引用与代理工作记录明确标注身份，完整原文固定为 e3d980d 的 docs/reviews/2026-11-28-composer-sizing.md。创建于上海时间 08:01，不改变 H01/H02 的原记录或准备日期。

实际切回会话后，完整来源仍展开、草稿仍在，但阅读锚从约 100px 下移到约 495px，漂移 **395px**。保留[真实失败](assets/2026-11-28-thread-reading/H04-result.json)与[来源准备身份](assets/2026-11-28-thread-reading/H04-start.json)。这不是人工计时结果，H04 没有据此通过。

随后用独立临时项目、45 段明确标注工程夹具和实际 Electron/IPC/SQLite 建立稳定回归，同一症状漂移 **691px**，见[红灯](assets/2026-11-28-thread-reading/red-result.json)。夹具只为锁定渲染顺序，不冒充真实记忆或人类收益。

## 原因与局部修复

返回会话时，线程卡片先挂上有界节选；上层依此恢复滚动，较短卡片让滚动位置被裁到当时可用范围。随后异步 toggle 才将已读缓存全文填入，卡片再撑高，锚点因此漂移。

修复只让**之前已明确展开且已读取的缓存全文**同步进入卡片，再交给上层恢复滚动。首次打开仍需显式展开，主动收起后仍只渲染节选，不增加来源读取、模型发送、权限、持久缓存或跨重启承诺。

[真实 H04 复核](assets/2026-11-28-thread-reading/H04-fixed-source-verification.json)：来源、草稿、scrollTop 和锚点均保持，偏移 **0px**，H01/H02 消息摘要核对未改。开发态合成回归同为 **0px**。

## 验证与视觉验收

- [全量](assets/2026-11-28-thread-reading/full-tests.txt)：1660 项，1655 通过、5 跳过、0 失败；[语法](assets/2026-11-28-thread-reading/syntax.txt)：381 文件。
- 壳/项目/slash/配置 60/54/54/48，另[原线程旅程](assets/2026-11-28-thread-reading/development-threads.txt) 60 项通过；保持草稿与隔离回归。
- 新[开发态回归](assets/2026-11-28-thread-reading/development-result.json) 16 项及[当前 macOS 包回归](assets/2026-11-28-thread-reading/packaged-result.json) 16 项通过，后者为 360px 深色窗口：展开前有界、明确读取全文、切会话后锚点 0px、草稿保持、收起状态保持、无渲染异常。
- [十步流水线](assets/2026-11-28-thread-reading/pipeline.json)全部退出 0，未重复已经完成的阶段。真实提供商调用 0；新旅程没有发送提问给模型，其它回归使用隔离假流/本机固定回复。

已打开检查真实 H04 的失败前后图及修复后图、开发态修复图，以及打包态深色窄窗的前后图。原文可读，滚动条、草稿与发送按钮可见，恢复前后定位相同；没有把滚动截图或点击耗时当人类恢复质量。

![打包态返回前](assets/2026-11-28-thread-reading/packaged-01-before.png)

![打包态返回后](assets/2026-11-28-thread-reading/packaged-02-after.png)

## 产物和当前验收入口

[包内容核对](assets/2026-11-28-thread-reading/package-content.json)：macOS/Windows 两候选各 213 个生产脚本与工作区逐字节一致，包含对应目标 Monty 组件。

- 新 macOS：`.verify/thread-reading-final/macos/mac-arm64/Owner Companion.app`，app.asar SHA-256 `bce3ade7f41f98bad125db21c751bdf14c040a7429f77aec118e723c0d8ebd6d`。
- 新 Windows x64：`.verify/thread-reading-final/windows/win-unpacked`，app.asar SHA-256 `ac10f3998f84b60fc38379797c09b6b806d2ad37722fda0e8f44ac82c14a9399`。

本机 `~/.owner-agent/acceptance/real-recovery-2026-11-28/open-recovery-current.command` 指向修复候选，校验摘要并防止误启动到已运行的旧原生实例；保留原 open-recovery.command 与 b5809f50… 产物供历史基线复核。新增[当前候选记录](assets/2026-11-28-thread-reading/current-application.json)，原 prepared.json 不覆盖，真实试验需记录实际执行版本。

磁盘空间不足以保留所有中间包，本轮核对哈希后只清理自建的 25e0db6 两个旧候选目录；源提交、全部构建日志、截图与摘要仍保留，见[保留记录](assets/2026-11-28-thread-reading/artifact-retention.json)。原 b5809f50… 固定隔日基线及上一轮 e3d980d 候选未动。

Windows 仅构建和源码/目标组件核对，开发态/打包态阅读回归已接 CI但未在 Windows 运行；候选未签名/公证或发布。没有新网络来源或提供商调用。

## H04 的真实准备边界

H04 线程 `thread_201e5d89-9643-4724-847f-9173ea5b4121`、会话 `chat_5766d220-50ae-40bc-bfe9-ed2ea4f20347`、来源消息 `8` 已落在持久化配置，保留真正交付记录与独立草稿。**只有材料准备和同窗口工程复核完成，跨日阅读现场尚未准备。** 来源展开及滚动状态按现有设计只在同一窗口保存，关闭本次准备应用后没有把缓存伪装成已跨日留存。正式场景需要使用者前一天在实际试验版本形成阅读现场并保持该实例，次日恢复再人工计时；若关闭或重启，须如实记录，不能重新展开后冒充恢复。

H03 尚缺正常工作中的真实分支切换；H05 尚缺明确授权的单个外部会话文件。没有为凑数切换仓库分支或读取个人会话。H01/H02 原时间不变，H04 不能计为正式场景通过，人工结果仍为 0/5；最早本地恢复日仍为 11 月 29 日，且需满足具体场景前提。

本轮按 readme-release-updater 更新 2026-11-28 唯一最新日期块，未推送；整体目标和所有人类/跨日/平台门槛继续未完成。
