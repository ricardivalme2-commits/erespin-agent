# 仓库复现与报告使用

## 快速入口

```bash
npm run test:offline
npm run demo
npm run evidence:verify
npm run report:validate -- docs/evidence/review-music-live/report.json
```

离线测试覆盖 12 个案例。`demo` 生成 `out/demo-*/index.html`，包括三个本地演示和一份真实工程实测存档。可用 `node tools/render-review.mjs 报告.json 新页面.html` 单独导出交互页。页面只读取已保存的报告，分享前请检查工程信息。

## 真实工程

安装 Node.js 20 或以上、Git 和嘉立创EDA专业版，确保 `lceda-pro` 可执行。可用 `LCEDA_CLI` 指定其完整路径。库检索需要编辑器能访问目标器件。使用以下命令会下载公开的 [MusicPlayer 工程](https://github.com/iyangming/esp32-music-player)，固定到 `dedf86c9390adb3f396346bea97fa5c5d0d9a530`。原项目的许可状态以其仓库为准，本仓库不收录该工程源文件。

```bash
npm run reproduce:music
# 指定新目录，或仅准备工程
node tools/reproduce-music.mjs out/music-prepared --prepare-only
```

如果 Git 克隆超时，可下载[同一提交的源码归档](https://github.com/iyangming/esp32-music-player/archive/dedf86c9390adb3f396346bea97fa5c5d0d9a530.zip)，解压并将内层 MusicPlayer 目录置于仓库旁。以下命令将工程复制到独立目录。工具按 [11 份输入的 Git 对象 ID](music-blobs.json) 核对内容，改版后再核对一次。路径有空格时用引号包住完整的 `--local=...` 参数。

```sh
node tools/reproduce-music.mjs out/music-local --local=../MusicPlayer
node tools/check-regressions.mjs . ../MusicPlayer
node tools/render-review.mjs out/music-local/report.json out/music-local/index.html
```

完整运行会执行 U4 的预置计划、库重绑、格式和 ERC/DRC 增量检查，可能耗时数分钟。输出目录含 `provenance.json`、`report.json`、`report.md` 和 `modified/`。查看 `completion.edaChecksComplete`。存量违规可能保留，电气签核仍需人工完成。此入口使用预置计划，无模型调用。

## 模型测试集

`docs/model-suite.json` 定义 MCU、LDO、多器件、未知型号、不存在位号和锁定位号六类诉求。模型须支持 OpenAI 兼容接口。先根据 `docs/model-comparison.example.json` 准备配置，并在环境变量中提供相应凭据。以下命令对每家模型重复运行两次，会产生 API 用量。

```bash
npm run compare:suite -- docs/model-comparison.example.json docs/model-suite.json out/model-suite-001 2
```

输出 `suite-results.json` 和每次运行的报告。成功项核对目标位号与型号，拒绝项核对阶段、原因代码、目标位号和输出状态，锁定项还要求正确的换型计划与实际回滚。汇总包含成功率、耗时和 Token 用量。该测试固定执行元数据范围的检查并调用已配置的真实模型，完整编辑器验收需单独运行真实工程流程。缺少凭据会记为跳过并返回非零退出码。

运行时保存 Git 基线、相关工作区状态、实际代码和工程字节的 SHA-256 摘要、测试集摘要，以及去除用户信息与查询参数的模型端点和公开设置。汇总工具直接沿用运行时记录，旧格式报告需保留原版工具解读。

```sh
node tools/summarize-model-suite.mjs out/model-suite-001/suite-results.json out/public-summary.json
```

[12 月 25 日同题结果](model-results-2026-12-25.json)使用修订后的评分器，每家 6/6，含 3 次接受、2 次裁决拒绝、1 次锁定回滚。该结果只适用于本次样本。

### 旧版评测记录

2026-12-24 的三模型复测各运行六个案例一次，均为 6/6。结果与逐案例耗时、Token 见[汇总 JSON](model-results-2026-12-24.json)。其中三个案例预期拒绝，拒绝阶段符合预期即计为通过。记录的耗时为案例执行时间之和，包含 CLI 开销，不含案例间等待。单次运行不足以评价模型稳定性。首次运行发现空替换计划的报告生成问题，修复后复测；Kimi 复测设置了案例间隔。

模型配置可用 `minIntervalMs` 设置两次案例启动的最短间隔。单个案例内的模型纠错仍可能额外发起请求。遇到 HTTP 429 时请检查厂商额度与频率限制。失败调用不计为预期拒绝。汇总中的 Token 仅统计服务端返回用量的调用，缺失用量不代表零消耗。

2026-12-24 汇总生成于模型执行代码合并之前。后续版本将共享调用模块纳入指纹范围，历史结果保留原指纹。

## CLI 诊断与报告

`apply` 的 JSON 输出包含 `diagnostics`，每项给出代码、阶段、原因和建议。异常默认输出简明提示，添加 `--json-errors` 可将顶层异常输出为 JSON。设置 `ERESPIN_DEBUG=1` 可附加调用栈。

报告契约位于 `schemas/eco-report.schema.json`，采用 JSON Schema 2020-12。`tools/validate-report.mjs` 校验本项目契约使用的关键字子集。`completion` 描述检查范围，`verification.finalChecks` 在后处理实际修改工程后记录最终格式与 ERC/DRC 增量检查。检查跳过时不会标为完整完成。

早期 `docs/evidence/real-*` 的部分原始报告生成于 `completion` 与 `postStages` 字段加入之前，保留原件供追溯。当前契约校验面向新报告，示例为 `docs/evidence/review-music-live/report.json`。

## 持续集成

GitHub Actions 在 Windows、Ubuntu 与 Node.js 20、22 的组合上重建基线、校验证据哈希和报告并运行离线测试。真实编辑器与付费模型测试需在具备相应环境的机器上执行。
