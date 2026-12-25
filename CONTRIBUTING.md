# 贡献指南

欢迎提交器件档案、测试案例、文档和工具改进。项目使用 Node.js 20 或以上，无 npm 运行依赖。

## 本地验证

```bash
npm run test:offline
npm run test:regressions
npm run demo
npm run evidence:verify
npm run report:validate -- docs/evidence/review-music-live/report.json
```

新增行为请附离线回归案例。涉及真实编辑器的改动还应记录客户端版本、输入工程版本、检查范围和结果。模型测试会产生 API 用量，默认 CI 不调用付费接口。

## 器件档案

在 `profiles/devices.json` 中记录型号、封装、信号与适用的电气参数，给出数据手册来源。新增替代关系需核对引脚、供电与封装，并用夹具验证接受和拒绝场景。缺失参数保留为未知。

## 提交变更

说明改动目的、验证命令和未完成的人工检查。保留已有证据的原始内容。新增证据放入 `docs/evidence/` 后运行 `npm run evidence:update` 并提交更新后的清单。请勿提交 API 凭据或含个人信息的日志。
