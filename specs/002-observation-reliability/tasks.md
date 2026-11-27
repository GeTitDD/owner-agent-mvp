# 任务

- [x] R02-T01 在 tests/observation-reliability.test.mjs 建立真实过滤器副作用与慢项目阻塞的失败测试。
- [x] R02-T02 在 src/ 中统一只读 Git 边界，验证恶意配置与普通仓库均符合预期。
- [x] R02-T03 在 src/watch/project-observer.mjs 完成公平调度、耗时补偿和休眠恢复，接入 desktop/main.cjs 生命周期。
- [x] R02-T04 完成运行审计、窗口覆盖状态及定位屏用户可见回执。
- [x] R02-T05 提供真实持续观察与进程状态验收入口，记录跨日和平台验收的真实覆盖。
- [x] R02-T06 跑回归、视觉验收，更新目标进度证据表；最终五组桌面回归、330 文件语法检查、CI YAML 与归档核验通过。

上述为代码任务，不代表产品阶段门槛全部通过。三个工作日、20 次已知变化、Windows 和人工使用结果保持待验收。证据见 docs/reviews/2026-11-27-observation-reliability-delivery.md。
