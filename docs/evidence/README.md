# 证据目录

[2026-12-25 复验](2026-12-25/)含严格检查、新旧回归及本机格式测试。报告中的绝对路径已替换为相对路径或命令名。运行版本、范围与限制见[开发记录](../development.md)。旧目录保留历史输出。

本目录保存提交进仓库的运行输出，文件哈希清单在 `docs/evidence/SHA256SUMS`，用 `npm run evidence:verify` 校验。

哈希只能证明这些文件在提交后没有被改动，不能证明任何人重跑都能得到相同结果，也不能替代独立复现。

采集环境：Windows（Git Bash）、Node v22.23.4（审查修订后于 2026-12-24 用 Node v22.23.2 重跑 `test-run.log`，并从同一 STM32Ruler `b8485fc` 重新导出 `export-stm32ruler/`）、`lceda-pro` `4.1.126.e878aa07`、未设置 `ERESPIN_OFFLINE`。采集日期 2026-12-22（真实模型运行采集于 2026-12-23，导出功能样例采集于 2026-12-23）。仓库以单个提交发布，本目录内容即该提交对应的工作树；没有写入提交号自身（提交号无法包含在自身内容里）。

来源说明：本轮真实工程取自公开仓库（`klxf/STM32Ruler_Demo.eprj3`、`iyangming/esp32-music-player`、`dfsmhfj/RealPassKeyBand`）。仓库不收录这些工程文件，复现时按各自仓库 URL 与 commit 克隆，把工程目录作为 `<project>`。

## 合成夹具（`fixtures/baseline`）

| 文件 | 命令 | 内容 |
| --- | --- | --- |
| `test-run.log` | `npm test`（未配置模型 Key，真实 `lceda-pro`） | 9 个测试案例全部通过；案例 1–3、5 的官方 `format validate` 为真实调用，案例 4 的真实模型调用因未配置 Key 记为跳过，案例 6–9 为离线逻辑（含编辑器 DRC 报告语义断言、OpenAI 兼容协议 mock、提交后阶段门控、电源树/材料清单导出） |
| `editor-check-case2.log` | `ERESPIN_EDITOR_CHECK=1 node src/cli.mjs case 2` | 案例 2 开启编辑器 ERC/DRC 增量检查后通过 |
| `case02-report.json` / `case02-ECO.md` | 同上 | 带 `verification.editorDrc` 的 ECO 报告：基线 3 条（sch `warn SHOWFLOATING`、sch `fatalError`、pcb `Connection Error/Common`），改后 3 条，新增阻断 0、新增警告 0、消除 0；`baselineClean=false` |

说明：基线夹具缺完整器件库且有一根悬空走线，编辑器 DRC 基线本身不干净。这里的通过只表示「换型没有新增违规」，不等于夹具通过了电气 DRC。

## 真实工程全流程（`real-*/`）

三条均执行 `node src/cli.mjs apply <project> "<诉求>" --plan-file <plan.json> --out out/<run> --report out/<run>-report.json --editor-check --rebind-library`，证据为真实编辑器调用产出（`simulated=false`，使用 `--plan-file` 因此 `llm=null`，未配置/未保存任何模型 Key）。

| 工程（commit） | 文件 | 内容 |
| --- | --- | --- |
| [klxf/STM32Ruler_Demo.eprj3](https://github.com/klxf/STM32Ruler_Demo.eprj3) `b8485fc` | `real-stm32ruler/{report.json,ECO.md,plan.json}` | 3 文件、13,799 条记录、64 颗器件（原理图 32 / PCB 32）、49 个网络、394 条焊盘网络。U1 `STM32F103C8T6 → GD32F103C8T6`：`passed=true`；记录级 2 行；重绑 `applied`（7 行 + 6 份文档：两端各 `FOOTPRINT` 183 + `SYMBOL` 250 + `DEVICE` 2 行）；DRC 151→151（新增阻断 0 / 警告 0），重绑后 151→151；`format validate` 新增错误 0（继承 28 / 133，旧版本存量）；残留旧器件引用 0；耗时 168,689 ms。基线 151 条全为存量 `pcb:Clearance Error/copperThickness1oz`。 |
| [iyangming/esp32-music-player](https://github.com/iyangming/esp32-music-player) `dedf86c`（`MusicPlayer`） | `real-music-u4/{report.json,ECO.md,plan.json}` | 8 文件、24,057 条记录、122 颗器件（61 / 61）、53 个网络、331 条焊盘网络。U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`：`passed=true`；记录级 3 行（原理图 BOM 属性 2 行 + PCB 器件 1 行）；重绑 `applied`（28 行 + 6 份文档：两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2 行）；DRC 2→2（新增阻断 0、新增警告 1 条目标 U4 的 `ATTRMATCHCODE`、消除 1 条），重绑后 2→2（新增 0 / 0）；`format validate` 新增错误 0（1 份 PCB 继承 4 条）；残留 0；耗时 242,074 ms。基线为 sch `warn/ATTRMATCHCODE` 1 + pcb `Netlist Error/Import Changes` 1。裁决警告 5 条，含 VOUT 网络 3V3 上 PCB 电容无 `Value` 属性无法读出容值 → 合计 0µF（如实标设计提示、不阻断）。 |
| [dfsmhfj/RealPassKeyBand](https://github.com/dfsmhfj/RealPassKeyBand) `a60aec0` | `real-passkey-ldo1/{report.json,ECO.md,plan.json}` | 2 文件、12,216 条记录、100 颗器件（50 / 50）、53 个网络、269 条焊盘网络。LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`：`passed=true`；记录级 1 行（PCB1 载荷 `DeviceName` JSON）；重绑 `applied`（6 行 + 6 份文档：两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2 行）；DRC 5→5（新增阻断 0 / 警告 0），重绑后 5→5（0 / 0）；`format validate` 新增错误 0（继承 4 / 5）；残留 0；耗时 131,851 ms。基线：sch `warn/SHOWDANDLING` 3、sch `warn/CHECKFLOATPIN` 1、pcb `Netlist Error/Import Changes` 1。 |

说明：三份报告的 `verification.afterGraph` / `libraryRebind.afterGraph` 内存图快照未写入（体积大），其余判定字段（`semanticDiff`、`changes`、`libraryRebind`、`editorDrc`、`cliValidation` 等）原样保存。克隆符号/DEVICE/嵌入 FOOTPRINT 的 UUID 每次随机生成，不同重跑结果里 UUID 不同不代表结果不一致。

## 真实模型端到端（`real-deepseek-*`、`real-qwen-*`、`real-kimi-*`）

同一组工程分别用三家国内厂商的 OpenAI 兼容端点真实调用模型生成计划（不传 `--plan-file`，`llm.simulated=false`），随后执行与上面相同的 `--editor-check --rebind-library` 流程。Key 只从运行环境读取，不保存，报告中也不含 Key。命令形如：

`ERESPIN_PROVIDER=openai ERESPIN_BASE_URL=<兼容端点> ERESPIN_API_KEY=<Key> ERESPIN_MODEL=<模型> node src/cli.mjs apply <project> "<诉求>" --out out/<run> --report out/<run>-report.json --editor-check --rebind-library`

| 厂商 / 模型 | 工程 | 文件 | 内容 |
| --- | --- | --- | --- |
| DeepSeek `deepseek-v4-pro` | STM32Ruler `b8485fc` | `real-deepseek-stm32ruler/{report.json,ECO.md}` | 模型输出 U1 `STM32F103C8T6 → GD32F103C8T6`，`latencyMs=4681`，tokens 6961+426=7387；`passed=true`、记录级 2 行、重绑 `applied`（7 行 + 6 份文档）、DRC 151→151→151（新增阻断 0 / 警告 0）、`format validate` 新增错误 0、残留 0；耗时 164,763 ms。 |
| 通义千问 `qwen3.8-max` | esp32-music-player `dedf86c` | `real-qwen-music-u4/{report.json,ECO.md}` | 模型输出 U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`，`latencyMs=43221`，tokens 10697+2176=12873；`passed=true`、记录级 3 行、重绑 `applied`（28 行 + 6 份文档）、DRC 2→2→2（新增阻断 0 / 警告 0，主阶段消除 1 条 `ATTRMATCHCODE`）、`format validate` 新增错误 0、残留 0；耗时 274,878 ms。 |
| 月之暗面 `kimi-k3`（`ERESPIN_TEMPERATURE=1`） | RealPassKeyBand `a60aec0` | `real-kimi-passkey-ldo1/{report.json,ECO.md}` | 模型输出 LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`，`latencyMs=9090`，tokens 8139+743=8882；`passed=true`、记录级 1 行、重绑 `applied`（6 行 + 6 份文档）、DRC 5→5→5（新增阻断 0 / 警告 0）、`format validate` 新增错误 0、残留 0；耗时 134,879 ms。 |

说明：模型只产出 `ChangePlan`（位号、原型号、目标型号、理由、风险提示），裁决/写入/复验/回滚仍由确定性代码完成；三份报告的计划均被裁决层接受，模型给出的风险提示保留在报告 `plan.risks` 中供人工复核。

## 电源树/材料清单导出（`export-stm32ruler/`）

`node src/cli.mjs export ../_real_projects/noncontest/STM32Ruler_Demo.eprj3 --out out/export-stm32ruler`（离线，不调用编辑器）的输出：

- `material-list.{json,md}`：32 个位号、合并后 19 条物料；档案已登记 1 个（U1 `STM32F103C8T6`），未登记 31 个；缺 Value 15 个、缺可读封装名 19 个、缺立创编号 17 个——均如实列出，不补猜测值；手册链接对已登记器件取档案 `sources`，其余按 C 编号生成立创商城产品页链接。
- `power-tree.{json,md}`：识别 4 个电源/地网（`+5V`、`3V3`、`VBAT`、`GND`），稳压器 0 个（工程中的 U2 `TLV75533PDBVR` 未录入档案，故不猜其 VIN/VOUT 与输出能力），主控 1 个（U1 `STM32F103C8T6`：VDD=`3V3`、VSS=`GND`、NRST、BOOT0、OSC_IN/OSC_OUT，档案标称 72 MHz / Flash 64 KB / RAM 20 KB）；`+5V` 轨去耦 C1+C3=1.1 µF，`3V3` 轨 6 颗电容合计 1.5 µF；`GND` 标注为地（0 V），`VBAT` 网名无法解析标称电压，列入提示（网名电压未知计数仅 1 个，不含地网）；负载电流、上电时序、固件时钟树与实测数据列为待人工提供项。相同输入重复导出字节一致（案例 9 断言）。

## 提交后阶段实测（`post-stages/`）

在 `real-stm32ruler` 重绑后的输出副本上直接调用 `src/eda/stage-tools.mjs` 的阶段函数（独立保存结果 JSON，不改变上面的主报告）：

| 文件 | 调用 | 内容 |
| --- | --- | --- |
| `swap-footprint-stm32ruler.json` | `runSwapFootprintStage`（`--swap-footprint --editor-check` 等价） | 试切 PCB U1 `Footprint` 引用 `b0ef…3c5a` → 目标封装 `f61ba303f9c38aca`（DEVICE `attributes.Footprint`）后，编辑器 DRC 151→195，新增 44 条 `pcb:Clearance Error/copperThickness1oz`；阶段 `status=rejected-by-drc` 并回滚，PCB 保留原封装引用。证明换封装必须带 DRC 门控，工具不自动重绘焊盘/走线。 |
| `autoroute-stm32ruler-3v3.json` | `runAutorouteStage(option='3V3', editorCheck=true)` | 作业 `autoroute-1` 约 69.7 s 达到 `state=completed, progress=100`，`save()` 后 `.epcb2` 改变；DRC 改前 151 → 改后 151（新增阻断 0 / 警告 0），阶段 `completed`。`RoutingNets=['3V3']`、`existingPrimitiveMode:'keep'`、`optimization:0`、`cornerStyle:0`。 |
| `autoroute-stm32ruler-all.json` | `runAutorouteStage(option=true, editorCheck=false)` | 全部网络作业约 34 s `completed`；几何记录总数 6607→6465（编辑器保存对 `PAD`/`LAYER`/`POLY` 记录的规范化），走线 `WIRE` 271→271、过孔 46→46（板子原有布线已完整，未新增走线）。该次未启用 `--editor-check`，因此 `drc.skipped=true`。 |

说明：编辑器自动布线引擎是闭源原生作业，本工具只验证了作业模型调用、轮询到终态、保存回写、磁盘变更与 DRC 门控可用，不保证任意板子都能布通，也不对布线质量（时序/阻抗/环路）作电气签核。

## 尚未包含的证据

- 系统级电气验证（SPICE/热/实测）数据：需要用户提供数据手册/模型/样板实测，工具本身不生成这些数据。详见 README「电气验证与系统级验证」。
