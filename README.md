# ReSpin · 嘉立创 EDA 工程增量换型 Agent

已有的 `.eprj3` 工程要换料，哪些记录会跟着变？ReSpin 把自然语言转成换型计划，逐项核对用户授权、器件档案和板上网络，只向副本写入改动。审阅页可查看字段前后值、拒绝理由、存量问题和待核对的焊盘。

#嘉立创EDA AI生态热身赛　·　[赛事](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)　·　[视频演示](https://www.bilibili.com/video/BV1bDUVzxEFX/)　·　[验收表](docs/acceptance.md)　·　[开发记录](docs/development.md)　·　[MIT 许可](LICENSE)

## 一条命令看演示

下载源码，在根目录用 Node.js 20 或以上版本执行。无第三方运行依赖，无需模型凭据或 EDA 客户端。

```sh
node tools/demo.mjs
```

打开终端列出的 `out/demo-*/index.html`。前三页现场运行 U1 换型、未知器件拒绝、锁定回滚。第四页读取已存档的 MusicPlayer 实测报告。页面支持按原理图、PCB、位号和字段筛选。每次运行都会新建目录。安装了 npm 也可以用 `npm run demo`。

## 从源码复现

```sh
git clone https://github.com/ricardivalme2-commits/erespin-agent.git
cd erespin-agent
node tools/run-offline-tests.mjs
node tools/check-regressions.mjs
node tools/evidence-hash.mjs --verify
```

| 检查 | 可独立执行的命令 | 预期结果 |
| --- | --- | --- |
| 解析合成样例 | `node tools/run-offline-tests.mjs 1` | 97 条记录、6 个器件、15 个网络 |
| 主控 U1 换型 | `node tools/run-offline-tests.mjs 2` | STM32F103C8T6，9 行改写，BOM 与网表通过，3 个旧库引用待重绑 |
| 禁止更改与回滚 | `node tools/run-offline-tests.mjs 3` | 拒绝虚构型号，锁定位号试写回滚，原工程不变 |
| 电源检查 | `node tools/run-offline-tests.mjs 5` | 拒绝 5.8 V 输入换用上限 5.5 V 的 LDO，未知电压明确标注 |
| 额外回归 | `node tools/check-regressions.mjs` | A–K 共 11 项，复现 0 项。加 `. MusicPlayer目录` 可核对第 12 项 |

自行生成一份工程副本、JSON 和 Markdown 报告，再转为本地审阅页。以下路径须未被占用。

```sh
node src/cli.mjs apply fixtures/baseline "把 U1 换成 STM32F103C8T6" --offline --plan-file fixtures/scenarios/plan-mcu-swap.json --out out/u1 --report out/u1.json
node tools/render-review.mjs out/u1.json out/u1.html
```

`--offline` 禁止在线模型和 EDA 调用。默认拒绝覆盖已有输出及报告。`--replace-output` 显式替换时备份原目录和同名报告，失败重试保留旧报告。`--dry-run` 可检查计划而不提交工程。

## 真实工程严格验收

安装并运行嘉立创 EDA 专业版，确认 `lceda-pro` 可用、器件库可访问。以下入口使用 Git 获取[固定版本 MusicPlayer](https://github.com/iyangming/esp32-music-player/tree/dedf86c9390adb3f396346bea97fa5c5d0d9a530/MusicPlayer)，校验 11 份输入文件并使用[随库计划](docs/evidence/review-music-live/plan.json)，无模型调用。已有源码时见[本地副本复现](docs/reproduction.md#真实工程)。

```sh
node src/cli.mjs doctor
node tools/reproduce-music.mjs
```

[12 月 25 日实测](docs/evidence/2026-12-25/music-report.json)将 U4 换为 LP5907MFX-3.3/NOPB。重绑后 ERC/DRC 为 2 → 2，新增阻断和警告均为 0。格式检查保留 4 条存量错误。3V3 对地 10 颗电容合计 40.6 µF，此值为整网标称总和。VIN 实际电压、负载是否在 250 mA 以内、有效容值和稳定性仍须确认。

默认 `passed` 按所请求范围判定。严格模式使用 `--editor-check --rebind-library --require-eda-checks`，核对 `completion.edaChecksComplete`。`eda-checked` 允许保留存量问题。13 份器件档案和 13 条替代关系用于筛选候选料。5 份 LQFP-48 主控档案各覆盖 12 个关键信号。报告列出已接网焊盘中的覆盖数和缺项。完整引脚、固件及实板表现仍需工程师验证。

## 模型提议和授权

先按[模型接入说明](docs/model-compat.md)设置本地环境变量。以下命令会调用模型，可能产生费用。模型仅提出 `ChangePlan`，程序独立核对原文中的位号、目标型号和保护要求。原文含糊时先预览，核实后可用 `--allow U1=STM32F103C8T6` 限定写入。

```sh
node src/cli.mjs apply fixtures/baseline "把 U1 换成 STM32F103C8T6，保持 U2 不变" --dry-run --lock U2
```

[三家模型同题实测](docs/model-results-2026-12-25.json)各 6/6。每家每题运行一次，含 3 次换型和 3 次预期拒绝或回滚。此组测试只跑元数据流程。编辑器验收单独记录。

[详细指南](docs/project-guide.md) · [模型评测与复现](docs/reproduction.md) · [验证记录](docs/verification-log.md) · [证据](docs/evidence/) · [人工流程对照](docs/manual-vs-tool.md) · [故障排查](docs/troubleshooting.md) · [贡献指南](CONTRIBUTING.md) · [更新记录](CHANGELOG.md)
