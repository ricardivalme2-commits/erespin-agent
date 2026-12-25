# 参赛目标验收表

目标用户为需要在已有嘉立创EDA专业版工程中评估器件替代方案的硬件工程师。工具根据自然语言提出替代计划，在登记的器件关系内改写工程并生成 ECO。建议按 AI Agent 赛道申报，最终以立项审核结果为准。

| 目标 | 验收方法 | 证据与边界 |
| --- | --- | --- |
| 解析工程和导出交接材料 | `node src/cli.mjs analyze fixtures/baseline` 和 `node src/cli.mjs export fixtures/baseline --out out/accept-export` | 案例 1、9，输出材料清单和电源树草稿 |
| 按计划增量换型 | `node src/cli.mjs case 2` | 核对原工程未改变、BOM 和焊盘网络一致；默认仅改元数据 |
| 拒绝不兼容计划并回滚 | `node src/cli.mjs case 3` 和 `node src/cli.mjs case 5` | 观察拒绝理由、原工程哈希及电气约束结果 |
| 重绑及编辑器增量复验 | 按[真实工程复现](reproduction.md#真实工程)执行 `node tools/reproduce-music.mjs` | 需要桌面客户端及可用器件库，检查 `completion.edaChecksComplete`；存量违规可能保留 |
| 自然语言模型接入 | `node src/cli.mjs case 4` 和 `node src/cli.mjs case 7` | 回放与本机 mock 可离线复现；真实调用需要模型配置，见 `model-compat.md` |
| 新增回归与改动对照 | `node tools/check-regressions.mjs` 和 `node tools/demo.mjs` | A–K 在本机复验。L 使用固定版本 MusicPlayer，详情见[开发记录](development.md) |
| 输出保护与检查状态 | `node src/cli.mjs case 10` | 已存在目录默认拒绝；显式替换保留备份；离线严格检查返回失败 |

## 验收边界

`passed` 默认表示所请求范围的流程通过。查看 `completion` 中的格式、ERC/DRC、库重绑状态。`eda-checked` 表示完成本工具定义的 EDA 增量检查，仍需工程师核对存量违规、数据手册、固件与样板。仿真、温升、瞬态和实板性能需要额外模型、负载条件与测量数据。当前不提供这些数据，因此不宣称完成系统电气签核。

历史真实工程实测使用了不同工程，见 `verification-log.md`。2026-12-25 已在同一合成工程与六类诉求上完成三模型元数据测试，各为 6/6，包含预期拒绝。结果见 [模型汇总](model-results-2026-12-25.json)，编辑器重绑需另行验证。

可按 [复现指南](reproduction.md#模型测试集) 配置并运行测试集。单诉求对照仍可使用 `node tools/compare-models.mjs docs/model-comparison.example.json fixtures/baseline "把主控 U1 换成 STM32F103C8T6" out/model-comparison-001`，输出各自报告及 `comparison.json`。调用会产生厂商 API 用量。
