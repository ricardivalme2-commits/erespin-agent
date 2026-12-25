# 验证记录

## 2026-12-25 · 0.2.0 复验

[本轮证据与复验条件](development.md)记录 12 个离线案例、12 个官方格式校验案例、12 项独立回归、三模型 18 个判定和真实工程严格增量检查。[MusicPlayer 实测](evidence/2026-12-25/music-report.json)中 3V3 对地标称总和为 40.6 µF。U1 合成样例现改写 9 行。

以下为历史输出。早期报告的 8 行改动和 0 µF 来自当时的字段同步、容值提取逻辑，保留供版本对照。

## 仓库扩展回归

- 12 个离线案例通过，包含本机模型模拟、报告契约、诊断和最终复验状态。
- 基线重建与提交文件一致，30 个证据文件哈希通过。
- 运行 `node tools/reproduce-music.mjs out/reproduce-music-validation`，固定版本 MusicPlayer 的 U4 重绑与 EDA 增量检查通过，新增阻断违规 0。生成报告通过契约校验。
- 三模型同测试集复测各 6/6，记录见 [模型汇总](model-results-2026-12-24.json)。此测试覆盖元数据范围。
- GitHub Actions 跨平台结果可查看 [CI 运行记录](https://github.com/ricardivalme2-commits/erespin-agent/actions/workflows/ci.yml)。

## 2026-12-24 回归与真实工程复验

- 当时 10 个离线案例通过。当前离线回归为 12 个案例，离线模式跳过官方格式与编辑器检查。
- 使用 `iyangming/esp32-music-player` 的 `dedf86c9390adb3f396346bea97fa5c5d0d9a530`，按预置计划将 MusicPlayer 的 U4 换为 LP5907。调用 `--editor-check --rebind-library --require-eda-checks`，官方格式校验与编辑器增量检查完成，重绑 `applied`，最终新增阻断违规 0。报告见 `evidence/review-music-live/`。
- 此次使用预置计划，未调用真实模型。合成基线的编辑器重绑因工程索引不完整未通过，严格模式返回失败。后续同样例模型对照见 [模型汇总](model-results-2026-12-24.json)。
- 编辑器增量通过仍需复核存量违规及实板电气表现。

本文件记录开发机上实际执行过的验证，原始输出在 `docs/evidence/`。可用 `npm test` 在本机重跑；`docs/evidence/SHA256SUMS` 可用 `npm run evidence:verify` 校验。

## 环境

| 项 | 值 |
| --- | --- |
| 操作系统 | Windows（Git Bash） |
| Node.js | v22.23.4 |
| 嘉立创EDA专业版 | `4.1.126.e878aa07`，CLI 为 `D:/lceda-pro/lceda-pro.exe` |

## 当前版本（单提交仓库，采集于 2026-12-22）

未设置 `ERESPIN_OFFLINE`，`format validate`、编辑器 DRC 与库检索均为真实调用。真实工程均取自公开仓库。

### 1. 合成夹具：`npm test`（真实模式，不配置模型 Key）

9 个案例全部通过，原始日志 `docs/evidence/test-run.log`。

- 案例 1：解析 97 条记录 / 6 个器件 / 15 个网络；官方校验；`regenerateProject` 计划被拒；行尾/空行/重复位号/报告路径/`--dry-run`/回滚回归；`--out`/`--plan-file`/`--autoroute-max-ms` 缺值明确报错，帮助列出案例 1–9
- 案例 2：换主控 U1 → STM32F103C8T6，授权改动 8 行，违规 0 条，残留旧器件库引用 3 项（不阻断）
- 案例 3：虚构型号被拒；锁定位号改动导致复验失败并回滚，原工程 SHA-256 不变
- 案例 4：录制回放通过（`simulated`）；GD32F103C8T6 pin-to-pin 0 处重映射；合成档案 `DEMO_REMAP_MCU` 2 处 `PAD_NET` 重映射；真实模型调用未配置，跳过
- 案例 5：CKS32 换型、LP5907 换 LDO（降额警告与逐项电气核对）、容值解析/电容统计、U1+U2 同计划、供电/输出电压与联合电源轨拒绝
- 案例 6（离线逻辑）：拼接记录解析与逐字节还原、只存 `Device` UUID 的型号还原、pin 兼容包/重绑写入与语义复验、BOM 多块 PCB 逐块核对与 `pendingRebind`、编辑器 DRC 报告语义（超时失败、离线 SKIPPED、警告不阻断、错误阻断、`baselineTouched`/`resolved`、`pendingNetlistSync`、`unopenedPages`）
- 案例 7（离线逻辑）：本机 `node:http` mock 验证 OpenAI 兼容协议（路径、Bearer 头、`messages`/`temperature`、响应与 usage、HTTP 400 错误透出）；未知 provider 直接报错且不发请求（仅保留 OpenAI 兼容协议）；档案别名归一、TSOT-23-5/SOT-23-5 共焊盘兼容、RT9080 → ME6211 引脚映射，封装不同拒绝
- 案例 8（离线逻辑）：DRC 存量分诊（ATTRMATCHCODE → 随重绑、Import Changes → 网表同步、Clearance/Connection/差分对 → 需人工，`invoke-error` 不计入）；换封装未启用 `--editor-check` 时拒绝盲切且不调用编辑器；自动布线离线返回 SKIPPED 且不伪造 jobId
- 案例 9（离线逻辑）：材料清单（位号合并、档案登记/替代、sources 链接与 C 编号兜底链接、缺失字段）；电源树（电源轨识别、LDO VIN→VOUT 与 `inputMinV/inputMaxV` 供电范围、主控 VDD/NRST/BOOT0、根轨、5V 接 3.3V 主控与 12V 接 ME6211 VIN 的越界警告、地网标为地（0 V）且不计入电压未知计数）；Markdown 段落与表格管道符转义；同一电容多焊盘同网只计一次、合并物料取首个非空 supplierPart；CLI 写出 4 个文件、重复导出字节一致、拒绝写入输入工程目录内、`--out` 缺值明确报错

### 2. 合成夹具：编辑器 ERC/DRC 增量检查

`ERESPIN_EDITOR_CHECK=1 node src/cli.mjs case 2` 通过，日志 `docs/evidence/editor-check-case2.log`、报告 `docs/evidence/case02-report.json` / `case02-ECO.md`。

- 基线 3 条（sch `warn/SHOWFLOATING`、sch `fatalError`、pcb `Connection Error/Common`），改后 3 条，新增阻断 0、新增警告 0、消除 0；`baselineClean=false`
- 夹具缺完整器件库、含悬空走线，基线本身不干净，只验证「换型未新增违规」，不等于通过 DRC

### 3. 真实工程全流程（`--editor-check --rebind-library`）

三条均使用 `--plan-file`（`llm=null`，不配置任何模型 Key），`scope=metadata-only+library-rebind`，`passed=true`、`libraryRebind.status=applied`、`bomCheck/netlistCheck/lockCheck` 通过、残留旧器件引用 0，原始报告与 ECO 在 `docs/evidence/real-*/`。同一组工程另用三家国内厂商真实模型各跑一条，见 3.4。

#### 3.1 STM32Ruler（`klxf/STM32Ruler_Demo.eprj3` commit `b8485fc`）

- 规模：3 文件、13,799 条记录、64 颗器件（原理图 32 / PCB 32）、49 个网络、394 条焊盘网络、6,457 条几何记录
- 计划：U1 `STM32F103C8T6 → GD32F103C8T6`（LQFP-48 pin-to-pin）
- 记录级：改动 2 行（原理图 BOM 属性 + PCB 器件），`changeCount=2`
- `format validate`：3 份文件新增错误 0（继承存量 0 / 28 / 133，工程本身旧版本字段告警）
- 编辑器 DRC：基线 151 条（全部 `pcb:Clearance Error/copperThickness1oz`）→ 改后 151 条（新增阻断 0 / 新增警告 0）→ 重绑后 151 → 151（0 / 0）
- 器件库重绑：`applied`；改写 7 行 + 新增 6 份文档（原理图 `FOOTPRINT` 183 + `SYMBOL` 250 + `DEVICE` 2 行；PCB `SYMBOL` 250 + `FOOTPRINT` 183 + `DEVICE` 2 行）；重绑语义复验通过
- 总耗时 168,689 ms

#### 3.2 esp32-music-player（`iyangming/esp32-music-player` commit `dedf86c`，`MusicPlayer`）

- 规模：8 文件、24,057 条记录、122 颗器件（61 / 61）、53 个网络、331 条焊盘网络、15,524 条几何记录
- 计划：U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`（SOT-23-5 pin-to-pin）
- 裁决：5 条警告（输入范围 2–6V → 2.2–5.5V、输出电流 0.5A → 0.25A、温度范围 -40–150°C → -40–125°C、目标标注输出放电、VOUT 网络 3V3 上 PCB 电容合计 0µF——该工程电容无 `Value` 属性无法读容值，如实标设计提示不阻断）
- 记录级：改动 3 行（原理图 `P8.esch2` BOM 属性 2 行 + PCB 1 行）
- `format validate`：8 份文件新增错误 0（仅 `pcb/PCB1.epcb2` 继承 4 条）
- 编辑器 DRC：基线 2 条（sch `warn/ATTRMATCHCODE` 1 + pcb `Netlist Error/Import Changes` 1）→ 改后 2 条（新增阻断 0、新增警告 1 条为目标 U4 的 `ATTRMATCHCODE`、消除 1 条）→ 重绑后 2 → 2（新增 0 / 0）
- 器件库重绑：`applied`；改写 28 行 + 新增 6 份文档（两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2 行）；重绑语义复验通过
- 总耗时 242,074 ms

#### 3.3 RealPassKeyBand（`dfsmhfj/RealPassKeyBand` commit `a60aec0`）

- 规模：2 文件、12,216 条记录、100 颗器件（50 / 50）、53 个网络、269 条焊盘网络、4,603 条几何记录
- 计划：LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB`
- 裁决：5 条警告（输入范围、输出电流、温度范围、输出放电、VOUT 网络 VCC 上 PCB 电容无 `Value` → 0µF 设计提示）
- 记录级：改动 1 行（`pcb/PCB1.epcb2` 载荷 `DeviceName` JSON）
- `format validate`：2 份文件新增错误 0（继承 4 / 5）
- 编辑器 DRC：基线 5 条（sch `warn/SHOWDANDLING` 3、sch `warn/CHECKFLOATPIN` 1、pcb `Netlist Error/Import Changes` 1）→ 改后 5 条（0 / 0）→ 重绑后 5 → 5（0 / 0）
- 器件库重绑：`applied`；改写 6 行 + 新增 6 份文档（两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2 行）；重绑语义复验通过
- 总耗时 131,851 ms

### 3.4 真实模型端到端（三家国内厂商，2026-12-23 重跑）

不传 `--plan-file`，由真实模型（OpenAI 兼容端点）生成 `ChangePlan`，再走完整 `--editor-check --rebind-library` 流程；Key 仅经环境变量传入，不保存。报告在 `docs/evidence/real-deepseek-stm32ruler/`、`real-qwen-music-u4/`、`real-kimi-passkey-ldo1/`。

| 厂商 / 模型 | 工程 | 模型输出计划 | 耗时 / tokens | 结果 |
| --- | --- | --- | --- | --- |
| DeepSeek `deepseek-v4-pro` | STM32Ruler `b8485fc` | U1 `STM32F103C8T6 → GD32F103C8T6` | `latencyMs=4681`；tokens 6961+426=7387 | `passed=true`；记录级 2 行；重绑 `applied`（7 行 + 6 文档）；DRC 151→151→151（新增阻断 0 / 警告 0）；`format validate` 新增错误 0；残留 0；164,763 ms |
| 通义千问 `qwen3.8-max` | MusicPlayer `dedf86c` | U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | `latencyMs=43221`；tokens 10697+2176=12873 | `passed=true`；记录级 3 行；重绑 `applied`（28 行 + 6 文档）；DRC 2→2→2（新增阻断 0 / 警告 0，主阶段消除 1 条）；`format validate` 新增错误 0；残留 0；274,878 ms |
| 月之暗面 `kimi-k3`（`temperature=1`） | RealPassKeyBand `a60aec0` | LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | `latencyMs=9090`；tokens 8139+743=8882 | `passed=true`；记录级 1 行；重绑 `applied`（6 行 + 6 文档）；DRC 5→5→5（新增阻断 0 / 警告 0）；`format validate` 新增错误 0；残留 0；134,879 ms |

三条报告 `llm.simulated=false`，模型给出的风险提示保留在 `plan.risks` 中（如输出电流降额、输入范围、输出电容要求）。

### 4. 提交后阶段实测（STM32Ruler 重绑后的输出副本）

结果 JSON 在 `docs/evidence/post-stages/`。这些阶段默认关闭，必须显式加 CLI 开关。

- **换封装尝试（`--swap-footprint --editor-check`）**：把 PCB U1 的 `Footprint` 引用从板载旧封装 `b0efb7fde3b99542_3c5afb0673db1e6b` 切到 DEVICE `attributes.Footprint` 指向的目标封装文档 `f61ba303f9c38aca`，编辑器 DRC 151 → 195（新增 **44** 条 `pcb:Clearance Error/copperThickness1oz`）。阶段返回 `status=rejected-by-drc, passed=false`，恢复快照，PCB 保留原封装引用。结论：已布线板上直接换库封装会引入 Clearance Error，必须门控并回滚；工具不做焊盘/走线重绘。
- **自动布线（`--autoroute`）**：
  - 仅布 `3V3`（`RoutingNets:['3V3']`，`existingPrimitiveMode:'keep'`，`optimization:0`，`cornerStyle:0`，`--editor-check`）：作业 `autoroute-1` 约 69.7 s 达到 `completed, progress:100`，`save()` 后 `.epcb2` 改变；DRC 151 → 151（新增阻断 0 / 警告 0），阶段 `completed, passed=true`。
  - 全部网络（不传 `RoutingNets`，未启用 `--editor-check`）：约 34 s `completed`；几何记录 6607 → 6465（编辑器保存对 `PAD`/`LAYER`/`POLY` 记录的规范化），`WIRE` 271 → 271、`VIA` 46 → 46——板子原有走线已完整，未新增走线。
- **修复存量尝试**：在 STM32Ruler 输出上调用 `importChanges({force:true})` 返回后组件/几何无变化，`Import Changes` 告警仍在；此前在切换了 PCB `Footprint` 引用的副本上同样无效。因此 `--fix-drc` 仅作为可尝试入口（需与 `--editor-check` 同用；未启用、编辑器不可用或调用失败记为 `passed=false`），无变化时恢复原输出并报 `no-change`，不声称自动修复存量。
- **DRC 分诊**：`triageDrcItem` 将 `ATTRMATCHCODE` 归为随重绑消除、`Import Changes` 归为网表同步、`Clearance/Connection/差分对/铜厚` 等归为必须人工；`invoke-error` 不计入违规。

### 4.1 电源树/材料清单导出（离线，真实工程 STM32Ruler）

`node src/cli.mjs export ../_real_projects/noncontest/STM32Ruler_Demo.eprj3 --out out/export-stm32ruler`，结果在 `docs/evidence/export-stm32ruler/`：

- 材料清单：32 个位号 / 19 条合并物料；档案已登记 1 个（U1 `STM32F103C8T6`），未登记 31 个；缺 Value 15 个、缺可读封装名 19 个、缺立创编号 17 个（如实列出，不补值）；未登记器件按 C 编号生成立创商城链接，已登记器件取档案 `sources`。
- 电源树：4 个电源/地网（`+5V`、`3V3`、`VBAT`、`GND`）；稳压器 0 个（U2 `TLV75533PDBVR` 未录入档案，不猜测其 VIN/VOUT）；主控 U1 的 VDD=`3V3`、VSS=`GND`、NRST、BOOT0、OSC_IN/OSC_OUT 均可从 PCB PAD_NET 还原；`3V3` 轨 6 颗电容合计 1.5 µF、`+5V` 轨 2 颗合计 1.1 µF；`GND` 标注为地（0 V），`VBAT` 网名无法解析电压列入提示（网名电压未知计数仅 1 个，不含地网）。
- 导出不包含负载电流、上电时序、固件时钟树与实测数据，这些只在文档中列为待人工提供项；相同输入两次导出字节一致（案例 9 断言）。

### 5. 编辑器 API 边界实验（驱动 #1/#2/#4/#5 的设计取舍）

- **原生器件替换容差**：调用 `eda.sch_SourcePrimitiveComponent.replace` 将 STM32F103C8T6 符号替换为 GD32F103C8T6 被编辑器拒绝：`REPLACE_REJECTED 符号外框宽度偏差超过 5%（当前 150，目标 270）…`（目标符号 PART BBOX ±135、引脚 x -145..145；原 STM32 符号 BBOX [-75,-125,75,125]）。编辑器本身只允许同尺寸符号直接替换；因此「任意改引脚定义/换符号图形」无法自动完成，工具的 pin 兼容换型走离线克隆原符号 + 目标 DEVICE 文档 + 切换引用。**#2 已支持的是同封装焊盘号重映射**（`profiles` 的 `signals` 映射 → `PAD_NET` 改写，案例 4 验证 2 处重映射）；跨符号/跨封装引脚定义差异仍需人工重画符号与连线。
- **自动布线作业模型**：`eda.pcb_Document.startAutoRouting(props)` 异步返回 `{jobId}`（实测 `autoroute-1`），必须轮询 `getAutoJobStatus(jobId)` 到 `completed`；提前退出/超时不会提交几何，超时需 `cancelAutoJob`。需要目标 PCB 已 `openDocument` 且 `waitForDocumentReady`（传文档 UUID），作业才会推进。`ULTRA_FAST` 需额外 `engineConfig`，未启用；同步 `autoRouting` 有 900 s 硬上限，未采用。
- **`importChanges` 无效**：`eda.pcb_Document.importChanges({force:true})` 对已重绑的 STM32Ruler 输出无组件/几何改动、`Import Changes` DRC 仍 1 条；对切换 PCB `Footprint` 的副本 DRC 仍 152 条。不能作为可靠自动修复入口。
- **换封装新增 DRC**：切到 TQFP 目标封装 `f61ba303f9c38aca` 后 DRC 151 → 195（+44 Clearance Error）；说明直接把库封装套到已布线板上会引入新增 Clearance Error。

### 6. 尚未验证与系统级验证边界

- 换型后的板子在真实制板/贴片流程中的表现，以及固件外设、时钟树、时序、纹波/瞬态等电气与系统级问题：工具只做了档案标称值核对与增量 DRC。系统级电气验证需要用户提供数据手册/SPICE 模型、电源树与负载/时序参数、样板实测数据（纹波、瞬态、温升、LDO 压差）、固件时钟树配置；工具不能替代制板实测与热测试。
- 编辑器 DRC 为增量比较，不是完整 ERC 签核；三个真实工程基线分别带 151 / 2 / 5 条存量问题，工具不消除它们，也未证明整板通过 DRC。
- `--rebind-library` 克隆符号沿用原符号图形与引脚坐标，未在 GUI 中逐脚核对目标符号图形差异（电气上按档案登记的 pin-to-pin 关系视为一致）。
- `--autoroute` 只验证了 STM32Ruler 全网络/3V3 作业能完成并保存，未验证其他板子的布通率、布线质量或时序/阻抗；`--swap-footprint` 在 STM32Ruler 上被 DRC 门控拒绝（+44），未找到可安全换 PCB 封装的真实工程样本；`--fix-drc` 实测无效果。
- 模型协议由案例 7 的本机 mock 覆盖；真实模型已用三家国内厂商各跑通一条（见 3.4），但未覆盖模型输出被拒后的纠错重试、余额不足/超时等失败路径的真实调用。
- 人工操作对照仅基于官方文档与实测指标，不包含人工耗时对照。
