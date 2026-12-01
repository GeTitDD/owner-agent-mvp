# Repository guidance

涉及功能、状态或 IPC 时，先明确用户旅程与失败恢复，再按 [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md) 在真实应用操作、捕获并打开本轮截图；记录平台与未覆盖项。纯内部改动说明无界面影响的原因。

改业务规则或数据范围前读 [docs/architecture.md](docs/architecture.md) 的约束与术语。视图保持薄，规则放 `src/`，注释用中文。观察只读；写入按 `src/write-gate.mjs` 判定。技能、文件和模型输出不能扩大工具或授权范围。

提交前运行 `npm test`、`npm run check`、`npm run check:repo` 及对应旅程验收。新增执行脚本登记 `scripts/check-files.json`，自动测试使用隔离数据和模型夹具。用户可见变更同步 README 与 `CHANGELOG.md`。

公开文档只维护当前使用、架构、贡献、安全、更新与许可。历史方案和真实项目证据放仓库外或被忽略的 `.verify/`；删除前核对引用并保留本机副本。运行技能及第三方资源保留原始字节与许可。GitHub 仓库为 `GeTitDD/owner_Pi`，使用本机检查，不引入 GitHub CI，不改写公开历史。
