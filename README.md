# ReSpin — 嘉立创EDA `.eprj3` 记录级改版工具

参赛话题：#嘉立创EDA AI生态热身赛

[参赛目标验收表](docs/acceptance.md) · [验证记录](docs/verification-log.md) · [复现与报告指南](docs/reproduction.md) · [故障排查](docs/troubleshooting.md) · [贡献指南](CONTRIBUTING.md) · [更新记录](CHANGELOG.md)

ReSpin 对嘉立创EDA专业版 `.eprj3` 工程做记录级改版：按自然语言诉求替换器件型号，同步原理图与 PCB 上的 BOM 属性，必要时按离线器件档案重映射焊盘号；可选地调用本机编辑器把目标器件的库文档写入工程并切换库引用（`--rebind-library`）。除被授权的修改行与新增的库文档外，其余字节保持原样。

大模型只负责把自然语言诉求转成结构化的 `ChangePlan`（位号、原型号、目标型号、理由）。裁决、写入、复验、回滚全部由确定性代码完成，模型没有写文件的路径。

## 模型能决定什么

- 输出一份 `ChangePlan` JSON：换哪个位号（必须存在于工程中）、从什么型号（必须与工程现状一致）、换成什么型号（必须在 `profiles/devices.json` 中，且替代关系已登记在 `compatibleSubstitutions`）、理由。一次改版可以包含多颗器件。
- 当前档案有 12 颗器件、12 条已验证替代关系。`ME6211C33M5G` 可选 LP5907MFX-3.3/NOPB、AP2112K-3.3TRG1、TLV70233DBVR、MIC5504-3.3YM5-TR（订货后缀别名 `ME6211C33M5G-N` 归一为档案型号）；`STM32F103C8T6` 可选 GD32F103C8T6 / CKS32F103C8T6 / APM32F103C8T6（LQFP-48 pin-to-pin）；`CH32V203C8T6` 可选 STM32F103C8T6 等；`RT9080-33GJ5`（TSOT-23-5，`altPackages: ["SOT-23-5"]`）→ `ME6211C33M5G`。料号、引脚与标称电气值来源记在档案的 `sources`。
- 型号不在档案、替代关系未登记、封装不同、信号缺失、器件类别不同、供电/输出电压不符、要求整板重生成，任一情况整单拒绝，零写入。
- 不接模型也能跑：`--plan-file` 直接传入一份 `ChangePlan`，后面的流程完全相同。

## 它做什么 / 不做什么

### 默认与已有能力

- 记录级改写：原理图 BOM 属性（`Manufacturer Part` / `Supplier Part` / `Value` / `DeviceName`）、PCB 器件属性与 `DeviceName` JSON；换型前后焊盘号不同的，按档案 `signals` 映射同步改 `PAD_NET` 并逐条核对恰好执行一次（`pinRemap`；夹具 `DEMO_REMAP_MCU` 验证 2 处重映射）。
- 不改布局、不移动器件坐标、不改板框；默认不改走线。
- 默认不更新器件库引用：`partId` 与 `Symbol` / `Device` UUID 仍指向旧器件，报告 `residualReferenceCheck` 列出残留项（不阻断）。
- `--rebind-library` 是可选第二阶段：在本地 `lceda-pro` 中按目标料号检索器件，把目标器件的 `DEVICE` 文档与克隆的 `SYMBOL` 文档写入原理图和 PCB 文件，并切换 `partId` / `Symbol` / `Device`（实例没有 `Symbol` 属性时，符号 UUID 取自嵌入 `DEVICE` 文档的 `attributes.Symbol`）。符号图形沿用原器件的（保证连线位置不变，仅替换文档 UUID、标题与 `PART` id）。封装按顺序选择：工程内已有同名 `FOOTPRINT` 文档就复用；没有时把编辑器采集到的目标 `FOOTPRINT` 文档写入原理图；两者都没有才复用旧封装。**PCB 的 `Footprint` 引用与原封装几何默认保持不变**（pin-to-pin 换型复用板上焊盘与走线几何），但会把 PCB 也补入新 `SYMBOL` / `FOOTPRINT` / `DEVICE` 文档并把板上原封装文档的 `META`（`title` / `tags` / `source`）指向新目标封装文档，使编辑器网表比对认定两端封装一致；旧器件独有的业务属性整条删除（不留 `value:null`）。失败时恢复为记录级元数据改版并写明原因，且整体 `passed=false`（显式请求了重绑却未成功，不算通过）。同一原理图/PCB 文件里同时重绑多颗器件时，各任务基于累积文本依次改写，不会互相覆盖。若工程实例只存 `Device` UUID、没有可写的名称属性，记录级阶段的 `bomCheck` 会标 `pendingRebind`，只有重绑成功并写入目标 `DEVICE` 文档后才整体通过。

### 提交后可选阶段（默认不启用，均需本机编辑器）

- `--autoroute [nets]`（#1 自动布线）：调用编辑器原生作业 `pcb_Document.startAutoRouting`（`existingPrimitiveMode:'keep'`，`optimization: FASTER`，可只布逗号分隔的网络如 `3V3,GND`，省略则全部网络），用 `getAutoJobStatus` 轮询到 `completed` 才 `save()` 并回写 `.epcb2`；超时会调用 `cancelAutoJob` 并丢弃；启用 `--editor-check` 时采集改前/改后 DRC，新增阻断违规整单回滚。`--autoroute-max-ms` 可调轮询上限（默认 180000）。不使用外网布线器；编辑器自带引擎是闭源的，本工具只负责安全调用、终态判定与回滚。
- `--swap-footprint`（#5 换封装尝试）：把 PCB 器件 `Footprint` 引用切到重绑写入的目标封装文档，**必须配合 `--editor-check`**；试切后重新采集编辑器 DRC，新增阻断违规即回滚并报告数量与分类。**不做符号重绘**：克隆符号沿用原引脚坐标；编辑器原生 `sch_SourcePrimitiveComponent.replace` 实测对符号外框宽度偏差超过 5% 的目标直接返回 `REPLACE_REJECTED`（如 STM32 150 vs GD32 270），任意不同尺寸符号/引脚图无法由编辑器或本工具自动替换，需要人工重画符号与连线。
- `--fix-drc`（#4 修复存量告警尝试）：调用编辑器原生 `importChanges({force:true})` 尝试同步网表类存量告警；**必须配合 `--editor-check`**（未启用时拒绝执行，避免未经 DRC 门控保留改动）；只有工程内容确实变化且 DRC 未新增阻断违规才保留，否则恢复原输出；编辑器不可用/调用失败/未执行均记为 `passed=false`。**Clearance Error、Connection Error、差分对、铜厚等布局/规则存量项不会自动修复**，需要人工改走线/焊盘/规则；报告给出分诊（`ATTRMATCHCODE` 随重绑消除、`Import Changes` 属网表同步、其余归人工），不伪造修复率。
- `src/eda/stage-tools.mjs` 的 `triageDrcItem` / `summarizeDrcTriage` 可对任意 DRC 结果做「随重绑可消除 / 可尝试自动修 / 必须人工」分类，`invoke-error` 不计入违规。

### 电气验证与系统级验证（#3 需要用户提供什么）

- 工具内置的是**静态标称值核对**：器件类别、板载供电网络是否落在目标供电范围、LDO 输出电压是否与电源轨一致、输入/输出电流与电压范围/温度范围是否收窄、LDO 压差与输入余量、静态电流、PSRR、输出噪声、EN 内部下拉/输出放电、VOUT 网络 PCB 电容是否满足最小输出电容、MCU 内核/主频/Flash/RAM；缺项如实标 `未校验`，不伪造通过。数值来自数据手册/立创页面标称值，不是实测或签核依据。
- **系统级电气验证无法仅靠工程文件与模型完成**。要往下做，需要你提供：
  1. 目标器件与关键无源件的官方数据手册（或 SPICE/IBIS 模型、厂商参考设计）；
  2. 板级原理图网表（可由本工具从工程导出）与电源树参数：各路输入电压范围、负载电流、上电时序、复位/BOOT/时钟要求；
  3. 实测数据：样板的纹波/噪声、负载瞬态、LDO 压差与温升、MCU 功耗与外设时序；没有样板的阶段可先用 SPICE（如 ngspice）做电源完整性/瞬态仿真，但需要模型与激励条件；
  4. 固件与时钟树配置（主频、外设、启动方式），用于确认换型后的兼容性。
- 本工具能做的是把网表/DSN 交给外部仿真器、对档案数值做静态核对、用编辑器做 ERC/DRC 增量比较；**不能替代制板实测、热测试与固件回归**。

### 编辑器 ERC/DRC 与官方格式校验

- 显式加 `--editor-check` 时，在临时副本上对改版前后各跑一次原理图 ERC 与 PCB DRC。阻断判定为改版后不新增 error/fatal 类违规、也不新增打不开的页面；新增 warn 单列不阻断；基线存量按类型分类列出（`inherited`），与换型位号相关的基线项记入 `baselineTouched` 并标注重绑后是否消除（`resolved`），不改写未授权记录去消除存量；单页打不开单列 `unopenedPages`。调用失败/超时记为复验失败；空结果会换新会话确认；离线或无客户端才是 SKIPPED。基线不干净时只做增量比较，不等同于电气正确。
- `format validate` 相对改版前基线做增量判定：真实工程常由旧版编辑器保存，新校验器会对既有字段报 `SCHEMA_REQUIRED` 等存量错误，只把新出现的 error 当失败。该校验只验证单文档格式，对库引用一律返回 `REF_UNVERIFIABLE`。
- 不解析 `.eprj3` 索引文件，只按目录扫描读取 `.esch2` / `.epcb2` / `.epan2` 记录流。

## 在真实工程上的结果

本轮真实工程全部取自开源仓库（嘉立创开源广场/公开 GitHub）。工程文件不重复收录，复现时按下列仓库与 commit 克隆后把工程目录作为 `<project>`。

| 工程（仓库 / commit） | 规模 | 计划 | 结果 | 总耗时 |
| --- | --- | --- | --- | --- |
| `klxf/STM32Ruler_Demo.eprj3` `b8485fc` | 3 文件、13,799 条记录、64 颗器件（原理图 32 / PCB 32）、49 个网络、394 条焊盘网络 | U1 `STM32F103C8T6 → GD32F103C8T6`（`--plan-file`） | 通过；记录级 2 行；重绑 `applied`（7 行 + 6 份文档：两端各 `FOOTPRINT` 183 + `SYMBOL` 250 + `DEVICE` 2 行）；DRC 151→151（新增阻断 0 / 新增警告 0），重绑后 151→151；`format validate` 新增错误 0（继承 28 / 133）；残留 0 | 168.7 s |
| `iyangming/esp32-music-player` `dedf86c`（`MusicPlayer`） | 8 文件、24,057 条记录、122 颗器件（61 / 61）、53 个网络、331 条焊盘网络 | U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | 通过；记录级 3 行；重绑 `applied`（28 行 + 6 份文档：`FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2，两端）；DRC 2→2（新增阻断 0 / 新增警告 1、消除 1），重绑后 2→2（0 / 0）；`format validate` 新增错误 0（1 份 PCB 继承 4 条）；残留 0；裁决警告 5 条（含 VOUT 电容 0µF：该工程 PCB 电容无 `Value` 属性，如实标设计提示不阻断） | 242.1 s |
| `dfsmhfj/RealPassKeyBand` `a60aec0` | 2 文件、12,216 条记录、100 颗器件（50 / 50）、53 个网络、269 条焊盘网络 | LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | 通过；记录级 1 行（PCB 载荷 `DeviceName` JSON）；重绑 `applied`（6 行 + 6 份文档：`FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2，两端）；DRC 5→5（新增阻断 0 / 新增警告 0），重绑后 5→5（0 / 0）；`format validate` 新增错误 0（继承 4 / 5）；残留 0；裁决警告 5 条（输入范围、输出电流、温度范围、输出放电、VOUT 电容 0µF） | 131.9 s |

说明：

- 三条命令均为 `node src/cli.mjs apply <project> "<诉求>" --plan-file <plan> --out out/<run> --report out/<run>-report.json --editor-check --rebind-library`；原始报告、ECO 与计划在 `docs/evidence/real-stm32ruler/`、`real-music-u4/`、`real-passkey-ldo1/`。证据为真实编辑器调用产出（`simulated=false`），未配置模型 Key（使用 `--plan-file`，`llm=null`）。
- 同一组工程另用三家国内厂商真实模型各跑一条（不传 `--plan-file`，`llm.simulated=false`）：DeepSeek `deepseek-v4-pro`（STM32Ruler，`latencyMs=4681`，tokens 7,387）、通义千问 `qwen3.8-max`（MusicPlayer，`latencyMs=43,221`，tokens 12,873）、Kimi `kimi-k3`（RealPassKeyBand，`latencyMs=9,090`，tokens 8,882），三条均 `passed=true`、重绑 `applied`、DRC 新增阻断 0、残留 0；报告在 `docs/evidence/real-deepseek-stm32ruler/`、`real-qwen-music-u4/`、`real-kimi-passkey-ldo1/`。
- 三个工程基线都不干净或带旧格式存量：STM32Ruler 基线 151 条 `pcb:Clearance Error/copperThickness1oz`（全为存量），`format validate` 存量 28 / 133；MusicPlayer 基线 `sch:ATTRMATCHCODE` 1 + `pcb:Netlist Error/Import Changes` 1；RealPassKeyBand 基线 5 条（`sch:SHOWDANDLING` 3、`CHECKFLOATPIN` 1、`pcb:Import Changes` 1）。工具只保证换型与重绑**没有新增阻断违规**，不消除存量、不证明整板通过 DRC。
- MusicPlayer 主阶段新增的 1 条警告是目标 U4 的 `ATTRMATCHCODE`（元数据已改、库引用仍是旧器件），重绑写入目标 `DEVICE` 属性后消失，所以重绑后 DRC 回到 2 条、消除 1 条。

### 提交后阶段实测（STM32Ruler 输出副本）

- **自动布线** `--autoroute 3V3`（仅布 3V3，`--editor-check`）：原生作业 `autoroute-1` 约 70 s 达到 `state=completed, progress=100`，`save()` 后 `.epcb2` 已变化；编辑器 DRC 改前 151 条 → 改后 151 条（新增阻断 0 / 新增警告 0），阶段 `passed=true`。`--autoroute`（全部网络）：约 34 s `completed`，几何记录总数 6607→6465（编辑器保存时对 `PAD`/`LAYER`/`POLY` 记录的规范化；走线 `WIRE` 271→271、过孔 46→46，板子原先已有布线，没有新增可见走线）。原始结果在 `docs/evidence/post-stages/autoroute-stm32ruler-*.json`。
- **换封装** `--swap-footprint --editor-check`：试切 PCB U1 `Footprint` 引用 `b0ef…3c5a` → 目标封装文档 `f61ba303f9c38aca` 后，编辑器 DRC 由 151 条增至 195 条（新增 **44 条** `pcb:Clearance Error/copperThickness1oz`），阶段按设计判定 `rejected-by-drc` 并回滚，PCB 保留原封装引用。原始结果 `docs/evidence/post-stages/swap-footprint-stm32ruler.json`。这说明**换封装会在焊盘几何不匹配时引入新违规，所以默认不换 PCB 封装，只做带 DRC 门控的试切**。
- **修复存量**：此前在 STM32Ruler 输出上实测 `importChanges({force:true})` 不改变组件/几何、也不消除 `Import Changes` 告警（阶段会报 `no-change` 恢复原输出），因此 `--fix-drc` 只作为可尝试入口，不承诺能修存量。

## 安装

需要 Node.js >= 20；真实校验需要本机安装嘉立创EDA专业版桌面客户端（`lceda-pro` CLI，已验证版本 `4.1.126.e878aa07`）。项目没有 npm 依赖。

```bash
git clone https://github.com/ricardivalme2-commits/erespin-agent.git
cd erespin-agent
node src/cli.mjs doctor      # 检查 CLI、编辑器端点、模型配置
npm test                     # 运行 12 个测试案例
```

`lceda-pro` 不在 PATH 时用 `LCEDA_CLI=D:/lceda-pro/lceda-pro.exe` 指定。没有客户端的机器上运行 `npm run test:offline`，官方校验会标记为 SKIPPED。CI 使用此离线模式，格式校验与编辑器 DRC 需在本机执行。

## 复验状态与输出保护

默认 `passed` 表示当前请求范围通过。报告的 `completion` 分别列出库重绑、格式检查和 ERC/DRC 状态。需要完整 EDA 增量检查时使用以下命令，并选择尚不存在的输出目录。

```bash
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" \
  --plan-file fixtures/scenarios/plan-mcu-swap.json --out out/checked-run \
  --report out/checked-run.json --editor-check --rebind-library --require-eda-checks
```

严格模式在检查缺失时返回非零退出码，已经生成的输出会保留供排查。库重绑需要编辑器可识别的真实工程索引，合成夹具可能无法在编辑器中完成重绑。可用真实工程按相同命令替换输入路径和计划。即使 `edaChecksComplete=true`，仍需人工复核电气与实板表现。

已有输出目录默认拒绝覆盖。确需替换时加 `--replace-output`，原目录保留为时间戳备份，路径见 `transaction.backupDir`。`--dry-run` 不提交工程，显式指定的报告仍会写入。

## 用法

```bash
# 工程语义摘要（器件、网络、记录数）
node src/cli.mjs analyze fixtures/baseline

# 单独调用官方格式校验器
node src/cli.mjs validate fixtures/baseline/sch/Main/P1.esch2

# 传入 ChangePlan 直接改版，不需要模型 API
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" \
  --plan-file fixtures/scenarios/plan-mcu-swap.json \
  --out out/respin --report out/respin-report.json

# 由模型实时提议（需先按 .env.example 配置 .env）
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" \
  --out out/live --report out/live-report.json

# 真实工程全流程：编辑器 DRC + 器件库重绑
node src/cli.mjs apply ../MusicPlayer "把 LDO U4 换成 LP5907MFX-3.3/NOPB" \
  --plan-file out/plan-music-u4.json \
  --out out/music-u4 --report out/music-u4-report.json --editor-check --rebind-library

# 可选提交后阶段：换封装试切（需 --editor-check）、修复存量尝试、自动布线
node src/cli.mjs apply <project> "<诉求>" --plan-file <plan.json> \
  --out out/run --report out/run-report.json --editor-check --rebind-library \
  [--swap-footprint] [--fix-drc] [--autoroute 3V3,GND] [--autoroute-max-ms 180000]

# 只预览，不落盘
node src/cli.mjs apply fixtures/baseline "换主控" --plan-file fixtures/scenarios/plan-mcu-swap.json --dry-run

# 导出材料清单与电源树草稿（离线，不调用编辑器）
node src/cli.mjs export ../MusicPlayer --out out/export-music
```

`export` 读取工程记录与离线档案，写出 `material-list.{json,md}`（按位号合并字段、档案登记/可替代关系、手册/立创商城链接、缺失字段）与 `power-tree.{json,md}`（电源/地网、稳压器 VIN→VOUT、主控 VDD/NRST/BOOT0/晶振网络、各轨电容与标称值对照警告）；供电/输入范围核对同时覆盖 MCU 的 `supplyMinV/supplyMaxV` 与 LDO 的 `inputMinV/inputMaxV`，GND 标为地（0 V）且不计入网名电压未知计数，同一电容多焊盘同网只计一次容值，Markdown 表格转义 `|`；工程记录里没有的负载电流、上电时序、固件时钟树与实测数据只在文档中列为待人工提供项，不编造。相同输入重复导出字节一致。

`--editor-check` 每次会打开工程副本，逐页串行执行两遍 DRC 并合并去重（基线一次、改版后一次；开启重绑时再多一次；每个提交后阶段若启用也各自前后各一次）。编辑器会话冷启动偶发整场返回空或调用超时：整套结果为空时会换新的编辑器会话确认（最多 3 个会话），调用失败/超时最多换 2 个会话，仍失败则判复验失败。典型完整流程约 2.2–4 分钟。`--editor-check` 在离线或找不到可用 EDA CLI 时记为 SKIPPED；CLI 存在但打开失败、超时或异常一律判复验失败（基线阶段同样判失败，不再伪装成 SKIPPED 放行）。`--rebind-library` 需要本机能打开编辑器并检索到目标料号；未安装 `lceda-pro` 或设置 `ERESPIN_OFFLINE=1` 时重绑失败并保留记录级元数据改版，整体 `passed=false`。

## 测试案例

| 案例 | 命令 | 内容 |
| --- | --- | --- |
| 1 | `node src/cli.mjs case 1` | 解析 97 条记录 / 6 个器件 / 15 个网络；官方校验；含 `regenerateProject` 的计划被拒；行尾、空行、重复位号、`--report` 越界、`--dry-run`、回滚等回归断言；布尔开关 `--editor-check false`/`--dry-run false` 解析与 `--report X.md` 派生 X.json；`--out`/`--plan-file`/`--autoroute-max-ms` 缺值明确报错，帮助列出案例 1–12 |
| 2 | `node src/cli.mjs case 2` | 换主控 U1 → STM32F103C8T6：8 行授权改动，`Name` 公式保留，原理图/PCB/BOM 联动，网表与几何不变，原工程 SHA-256 不变，输出 `out/case02-ECO.md` |
| 3 | `node src/cli.mjs case 3` | 虚构型号在裁决层被拒；改动被锁定位号时复验失败并回滚 |
| 4 | `node src/cli.mjs case 4` | 录制回放走通模型提议路径（报告标注 `simulated`）；GD32F103C8T6 为 pin-to-pin，0 处重映射；合成档案 `DEMO_REMAP_MCU` 验证 2 处 `PAD_NET` 重映射（#2 引脚重映射路径）；目标型号写成档案别名时按 aliases 归一为规范主键；配置真实 API 后自动执行真实调用并写入 `out/model-run.json` |
| 5 | `node src/cli.mjs case 5` | 电气约束：CKS32F103C8T6 换型（3.3V 供电在 2.0–3.6V 内）；LP5907 换 LDO（输出 3.3V 一致，0.5A→0.25A 降额警告；逐项核对输入范围、压差与 VIN 余量、静态电流、PSRR、输出噪声、温度范围、EN/下拉/输出放电、输出电容，缺项如实记未校验）；容值解析（nF/uF/µF/pF/EIA）与 VOUT 网络 PCB 电容统计；U1+U2 同时换型；合成 1.8V 器件、1.8V LDO 分别被供电/输出电压约束拒绝；同计划 LDO 换 1.8V 时联合电源轨拒绝 3.3V MCU |
| 6 | `node src/cli.mjs case 6` | 离线：同一行拼接两条记录可解析且未改动时逐字节还原；按行定位修改拒绝拼接行、其余行不变；末尾记录漏 `\|`（CRLF）可解析并逐字节还原；无 Designator 的 COMPONENT 不计入器件；只存 `Device` UUID 时按嵌入 `DEVICE` 文档标题还原型号；合成最小工程验证 pin 兼容包与重绑写入（旧属性整条删除、PCB 板载封装 META 跟随、SYMBOL/FOOTPRINT/DEVICE 写入两端）与语义复验；BOM 多块 PCB 逐块核对与 `pendingRebind`；编辑器 DRC 报告语义（超时判失败、离线 SKIPPED、新增警告不阻断、新增错误阻断、`baselineTouched`/`resolved`、`pendingNetlistSync`、`unopenedPages`、基线调用失败判失败）；同一文件多器件重绑互不覆盖；带焊盘重映射换型的重绑复验；collectEditorDrc 分类（无 CLI→SKIPPED，CLI 打开失败→ran:false） |
| 7 | `node src/cli.mjs case 7` | 本机 `node:http` mock 验证 OpenAI 兼容协议（`/chat/completions`、Bearer 头、temperature、响应/usage 解析、HTTP 400 错误透出）；未支持的 provider 直接报错且不发请求（仅保留 OpenAI 兼容协议）；器件档案：订货后缀别名归一（`ME6211C33M5G-N`）、TSOT-23-5/SOT-23-5 显式共焊盘兼容（`altPackages`）、RT9080-33GJ5 → ME6211C33M5G 引脚映射，封装不同仍拒绝 |
| 8 | `node src/cli.mjs case 8` | 提交后可选阶段的离线逻辑：DRC 分诊（ATTRMATCHCODE→随重绑、Import Changes→网表同步、Clearance/Connection/差分对→需人工，invoke-error 不计入）；换封装未启用 `--editor-check` 时拒绝盲切且不调用编辑器；修复存量未启用 `--editor-check` 时拒绝执行且 `passed=false`；自动布线离线返回 SKIPPED、不伪造 jobId/布通率 |
| 9 | `node src/cli.mjs case 9` | 电源树/材料清单导出（离线）：按位号合并原理图/PCB 字段、档案登记与替代关系、手册链接（sources 优先/C 编号兜底）；电源轨、稳压器 VIN→VOUT（含 LDO `inputMinV/inputMaxV` 供电范围映射）、主控 VDD/NRST/BOOT0 网络与拓扑根轨；5V 接 3.3V 主控、12V 接 ME6211 VIN 的越界警告；地网标为地（0 V）且不计入电压未知计数；Markdown 表格管道符转义；同一电容多焊盘同网只计一次、合并物料取首个非空 supplierPart；CLI 四次文件写出、重复导出字节一致、拒绝写入输入工程目录内、`--out` 缺值明确报错 |
| 10 | `node src/cli.mjs case 10` | 已有输出保护、显式替换备份、严格模式下跳过检查时返回失败 |
| 11 | `node src/cli.mjs case 11` | 报告契约、CLI 诊断与离线最终复验状态 |
| 12 | `node src/cli.mjs case 12` | 本机模型模拟、重复运行、成功率与 Token 汇总 |

默认 `npm test` 不启用编辑器 ERC/DRC（逐页打开编辑器较慢）。需要时执行 `ERESPIN_EDITOR_CHECK=1 node src/cli.mjs case 2`（需本机安装 `lceda-pro`）。

## 模型接入

配置写在 `.env`（模板见 `.env.example`），凭据只从环境变量或 `.env` 读取，不写入提示词、日志或仓库。**只使用 OpenAI Chat Completions 兼容协议**（`/chat/completions` + `Authorization: Bearer`），适配国内三家实测厂商及任何 OpenAI 兼容端点；默认配置为 DeepSeek，`.env.example` 给出通义千问（`https://dashscope.aliyuncs.com/compatible-mode/v1`，`qwen3.8-max`）与 Kimi（`https://api.moonshot.cn/v1`，`kimi-k3`，需 `ERESPIN_TEMPERATURE=1`）示例。未配置 Key 时默认选择回放模式，须显式设置 `ERESPIN_REPLAY_FILE=fixtures/scenarios/replay-plan.json` 才能运行回放，仅供自测。也可用 `--plan-file` 直接提供计划。不包含其他厂商私有协议适配。

真实模型调用需要用户自行在 `.env` 配置有效 Key；仓库不保存任何 Key。协议层由案例 7 的本机 mock 验证；仓库证据包含三家国内厂商的真实模型运行报告（`docs/evidence/real-deepseek-stm32ruler/`、`real-qwen-music-u4/`、`real-kimi-passkey-ldo1/`），Key 不保存，模型耗时与 token 用量记录在各报告 `llm` 字段。`docs/model-compat.md` 记录配置方式、mock 覆盖与失败行为。

同一测试集的模型比较方法见[复现与报告指南](docs/reproduction.md#模型测试集)，实测数据见[三模型汇总](docs/model-results-2026-12-24.json)。模型实测仅覆盖元数据改版，编辑器与电气验证需单独执行。

## 目录结构

```
src/core/        记录流解析、语义图、约束锁定、裁决、ECO 写入、事务、报告、器件库重绑
src/llm/         模型客户端、ChangePlan Schema、提示词
src/eda/         lceda-pro 封装、编辑器 DRC、库采集、闭环复验、提交后阶段（自动布线/换封装/修复尝试/DRC 分诊）
src/agent.mjs    主编排
src/cli.mjs      命令行入口
profiles/        离线器件档案（模型只能从中选目标型号）
fixtures/        基线工程、场景计划、测试专用合成档案、录制回放
tools/           基线工程生成器、证据校验脚本
tests/           12 个测试案例
docs/            模型兼容记录、验证记录、人工对照、evidence 原始输出
```

## 许可

MIT。
