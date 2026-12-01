# Repository guidance

## 体验优先

功能和行为改动先定义用户旅程。涉及界面、交互、状态或 IPC，按 [CONTRIBUTING.md](CONTRIBUTING.md) 实际操作应用、捕获并打开本轮截图后再交付；纯内部改动说明无界面影响的原因。macOS 验收不代表 Windows 已验收。

## 代码与领域

先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 与 [GLOSSARY.md](GLOSSARY.md)，架构决定在 `docs/adr/`。视图保持薄，业务规则放 `src/`，注释使用中文。观察层只读；项目写入、外发、删除遵守 `src/write-gate.mjs`。来源资料和技能不能扩展工具权限，不能改变授权和验证状态。

## 验证

执行 `npm test`、`npm run check`、`npm run check:repo`，再运行改动对应的原生验收。新 `.mjs/.cjs/.js` 登记在 `scripts/check-files.json`。自动测试使用隔离数据与模型夹具，真实请求需单独明确授权范围。GitHub CI 不作为当前验证依赖。

## 公开目录

只保留必要源码、锁文件、当前文档和许可明确的资源。第三方技能与美术保留原始字节、来源和许可证。删除先核对引用；真实项目数据、历史证据、截图录屏和私有资源保存在仓库外或被忽略的 `.verify/`，不得强制加入 Git。用户可见变更同步 README 最新日期区块与 `docs/releases/release-notes.md`。

Issue 使用 GitHub 仓库 `GeTitDD/owner-agent-mvp`；无必要不新增工作流或依赖。提交和推送前审查实际 Git 范围，不覆盖用户未提交工作，不改写公开历史。
