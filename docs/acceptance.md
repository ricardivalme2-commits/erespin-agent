# 参赛目标验收表

目标用户为需要在已有嘉立创EDA专业版工程中评估器件替代方案的硬件工程师。工具根据自然语言提出替代计划，在登记的器件关系内改写工程并生成 ECO。建议按 AI Agent 赛道申报，最终以立项审核结果为准。

| 目标 | 验收方法 | 证据与边界 |
| --- | --- | --- |
| 解析工程和导出交接材料 | `node src/cli.mjs analyze fixtures/baseline` 和 `node src/cli.mjs export fixtures/baseline --out out/accept-export` | 案例 1、9，输出材料清单和电源树草稿 |
| 按计划增量换型 | `node src/cli.mjs case 2` | 核对原工程未改变、BOM 和焊盘网络一致；默认仅改元数据 |
| 拒绝不兼容计划并回滚 | `node src/cli.mjs case 3` 和 `node src/cli.mjs case 5` | 观察拒绝理由、原工程哈希及电气约束结果 |
| 重绑及编辑器增量复验 | 参照 README 的完整检查命令 | 需要桌面客户端及可用器件库，检查 `completion.edaChecksComplete`；存量违规可能保留 |
| 自然语言模型接入 | `node src/cli.mjs case 4` 和 `node src/cli.mjs case 7` | 回放与本机 mock 可离线复现；真实调用需要模型配置，见 `model-compat.md` |
| 输出保护与检查状态 | `node src/cli.mjs case 10` | 已存在目录默认拒绝；显式替换保留备份；离线严格检查返回失败 |

## 验收边界

`passed` 默认表示所请求范围的流程通过。查看 `completion` 中的格式、ERC/DRC、库重绑状态。`eda-checked` 表示完成本工具定义的 EDA 增量检查，仍需工程师核对存量违规、数据手册、固件与样板。仿真、温升、瞬态和实板性能需要额外模型、负载条件与测量数据。当前不提供这些数据，因此不宣称完成系统电气签核。

真实模型对比应对每家厂商使用同一版本、同一工程和同一诉求，保存模型版本、命令、报告与预期结果。历史实测使用了不同工程，见 `verification-log.md`，不能据此宣称同样例横向对比已完成。

可复制 `model-comparison.example.json` 后调整模型名称与端点，把各厂商凭据配置到对应的环境变量。运行 `node tools/compare-models.mjs docs/model-comparison.example.json fixtures/baseline "把主控 U1 换成 STM32F103C8T6" out/model-comparison-001`。脚本对每个模型使用同一输入，输出各自报告及 `comparison.json`。缺少凭据的模型记为跳过，退出码为非零。调用会产生厂商 API 用量。
