# ReSpin — 嘉立创EDA工程增量换型工具

面向已有 `.eprj3` 工程的器件替代评估。模型将自然语言转为 `ChangePlan`，工具按离线器件档案裁决、改写记录并复验，生成 ECO 报告。

参赛话题：#嘉立创EDA AI生态热身赛

## 快速开始

需要 Node.js 20 或以上。项目无 npm 运行依赖。

```bash
git clone https://github.com/ricardivalme2-commits/erespin-agent.git
cd erespin-agent
npm run test:offline
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" --plan-file fixtures/scenarios/plan-mcu-swap.json --out out/demo --report out/demo.json
```

输出目录须尚不存在。演示使用预置计划，生成改版工程与 JSON、Markdown 报告。真实模型调用可参考 [模型接入指南](docs/model-compat.md)。

## 能力与边界

- 核对位号、原型号、替代关系、封装、引脚和已有电气档案，拒绝无法验证的替代。
- 同步原理图与 PCB 的器件属性，必要时重映射焊盘号，并检查网表与授权改动范围。
- 可选用本机嘉立创EDA专业版执行库重绑、格式及 ERC/DRC 增量检查。使用 `--editor-check --rebind-library --require-eda-checks` 要求完整检查。
- 导出材料清单与电源树草稿。实板性能、固件兼容和系统电气签核仍需人工验证。

## 验证与复现

离线回归共 12 个案例。三家模型在同一元数据测试集各运行六例，复测均为 6/6，包含预期拒绝案例。真实工程的编辑器检查结果见详细记录。存量违规可能保留。

- [复现与报告指南](docs/reproduction.md)
- [三模型测试汇总](docs/model-results-2026-12-24.json)
- [验证记录](docs/verification-log.md) · [原始证据](docs/evidence/)
- [项目详细指南](docs/project-guide.md) · [人工流程对照](docs/manual-vs-tool.md)

## 使用与维护

```bash
node src/cli.mjs doctor
node src/cli.mjs analyze fixtures/baseline
node src/cli.mjs export fixtures/baseline --out out/export
```

完整 EDA 检查需要本机安装并运行嘉立创EDA专业版。详见 [故障排查](docs/troubleshooting.md)、[验收表](docs/acceptance.md)、[贡献指南](CONTRIBUTING.md) 和 [更新记录](CHANGELOG.md)。

许可为 MIT。
