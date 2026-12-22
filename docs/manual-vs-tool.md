# 与人工操作的对照

先说明口径：本文只做官方文档流程与本工具实测指标的对照，不做人工耗时对照或受控实验。下面把两件事放在一起对照：

1. 三家 EDA 官方文档记载的人工替换与同步流程（检索于 2026-12-20，来源见文末）；
2. 本工具在真实工程 STM32Ruler、esp32-music-player、RealPassKeyBand（`docs/evidence/real-*/`）上的实测指标。

嘉立创EDA专业版本身就有图形化的器件管理器，可以替换器件并保留位号与唯一 ID，所以「人工做不到记录级替换」并不成立。差异主要在流程约束、改动凭证、自动复验与可重复执行上。

## 1. 人工流程（官方文档口径）

### 嘉立创EDA专业版

- **替换入口**：PCB 中「顶部菜单 - 工具 - 器件管理器」，或选中器件后在右侧属性面板点击器件属性输入框；替换前可预览目标器件的符号、封装、实物图与属性。
- **属性处理策略**（三选一）：合并属性（目标优先）／合并属性（当前优先）／目标器件为准（当前元件属性全部舍弃）；另有「空值」勾选，非关键属性优先保留不为空的项。
- **关键属性开关**：保留位号和唯一 ID、保留当前封装、保留当前 3D 模型。勾选保留当前封装/3D 模型后，属性呈蓝色表示存在覆盖，右键删除可还原为目标器件关联的封装/模型。
- **原理图侧器件管理器**：查看当前器件与备选器件；可为多个元件添加备选器件，或把同一器件批量「设置为当前器件」。
- **同步**：原理图 → PCB 用「设计 - 更新/转换原理图到 PCB」；PCB → 原理图用「设计 - 更新 PCB 到原理图」/「设计 - 从 PCB 导入变更」。官方明确 PCB 转原理图**只支持元件属性修改**，元件增删、网络修改不会转到原理图。
- **工作方式**：交互式 GUI，选择目标器件与开关、执行替换、再手动触发单向/反向同步；没有内置的「按档案校验替代关系」「逐行授权清单」「失败自动回滚」或 CI 可重复运行。

### KiCad（9.0 参考手册）

- **批量改字段**：「工具 → 编辑符号字段…」（Symbol Fields Table），表格逐格编辑、可拖选复制粘贴、按字段分组与通配符过滤；批量改封装另有「分配封装…」。
- **替换符号**：`Change Symbol…`（单个）/ `Change Symbols…`（批量）/ `Update Symbol from Library…`（批量按库更新）。
- **唯一 ID 与位置**：官方 pcbnew 文档说明，原位改符号会保留内部标识；**删除后重新添加符号会生成新 ID**，前向标注时旧封装会被删、新封装被加，从而丢失布局位置、需要重新摆放。
- **同步**：`Update PCB from Schematic`（F8）先列出待应用变更，确认后才改 PCB；反向 `Update Schematic from PCB` 只能同步位号、Value、封装分配、网络名等指定类别。

### Altium Designer

- **批量改参数**：`Tools » Parameter Manager`（Parameter Table Editor），表格里多选/编辑；更改不会立即生效，而是通过 Engineering Change Order（ECO）完成。
- **替换已放置元件**：单个元件在属性面板点设计条目 ID 的「…」→ `Replace…`，就地替换并保留现有连线；批量用 ActiveBOM 文档右键 `Operations » Change…`，弹出 ECO 由 `Validate Changes` / `Execute Changes` 对项目内同元件的每个实例生效。
- **同步**：Design » Update PCB / Update Schematic 或 Project » Show Differences，生成 ECO 校验并执行；PCB → 原理图只同步位号、Comment、封装等有限内容。

## 2. 与本工具的逐项对照

| 维度 | 人工（以嘉立创EDA专业版为主） | ReSpin |
| --- | --- | --- |
| 输入 | 人在器件管理器/属性面板里选目标器件 | 自然语言诉求由模型转成 `ChangePlan`，或 `--plan-file` 直接给计划 |
| 目标来源 | 编辑器器件库/人工判断可替代性 | 只接受 `profiles/devices.json` 中已登记替代关系的型号；档案记录料号、封装、引脚与电气值来源 |
| 写入前校验 | 人工核对数据手册与属性策略 | Schema 校验、位号/原型号一致性、同封装、信号齐全、供电/输出电压、输入范围与输出电流降额、温度范围、LDO 压差与输入余量、静态电流、PSRR、输出噪声、EN 内部下拉/输出放电、输出电容、MCU 内核/主频/Flash/RAM 核对与联合电源轨检查；缺项标「未校验」，阻断项不通过则整单拒绝零写入 |
| 改动范围 | 编辑器执行替换与同步，改动范围由编辑器决定，人看不到逐行清单 | 记录级改写，只改授权行；每行前后值写入 ECO JSON/Markdown；未登记改动会被逐行复验判违规 |
| 库引用 | 器件管理器可保留位号/唯一 ID/封装/3D 模型 | 默认不改库引用并明确标出残留；`--rebind-library` 写入目标 `DEVICE` 文档与克隆 `SYMBOL` 文档并切换 `partId`/`Symbol`/`Device`；原理图封装优先复用工程内同名 `FOOTPRINT`、没有时嵌入编辑器采集的目标封装文档；PCB 保留原封装几何/引用，并补入 `SYMBOL`/`FOOTPRINT`/`DEVICE`、同步板上封装文档 META（title/tags/source），旧器件独有属性整条删除 |
| 同步范围 | 原理图→PCB 全量；PCB→原理图仅元件属性 | 同一次写入同时覆盖原理图 BOM 属性、PCB 器件属性与器件库文档，不依赖单向同步动作 |
| 验证 | 人工检查，或手动触发 DRC；结果留在 GUI 里 | `format validate` 相对基线增量 + 逐行授权 + 位号/网络/位置/板框/几何数量 + 器件—焊盘—网络完整映射 + BOM 双端一致（多块 PCB 逐块核对）+ 可选编辑器 ERC/DRC 增量比对（存量按类型分类、相关基线项标注重绑后是否消除、单列打不开页面；重绑后再独立比一次）；提交后可选阶段（`--swap-footprint` / `--autoroute` / `--fix-drc`）各自带 DRC 增量门控与自动回滚 |
| 失败处理 | 依赖编辑器撤销或人工回退 | 临时副本上执行，复验不过删除副本、原工程字节不变；重绑失败恢复到记录级元数据版本 |
| 可重复与审计 | 依赖人的操作，难以在 CI 重放 | 无头 CLI；ECO 报告（JSON + Markdown）；证据目录与 SHA256SUMS |
| 不做什么 | —— | 默认不布局布线、不改走线/坐标/板框；电气核对仅到档案标称值；DRC 是增量比较，不是完整 ERC 签核；不自动重绘符号/焊盘、不自动修复 Clearance 等布局存量问题 |

## 3. 本次实测数据（真实工程）

三个工程均用 `--plan-file` 跑 `--editor-check --rebind-library`（不配置模型 Key），报告在 `docs/evidence/real-*/`；另用 DeepSeek / 通义千问 / Kimi 真实模型各跑一条，结果见 `docs/evidence/real-deepseek-stm32ruler/`、`real-qwen-music-u4/`、`real-kimi-passkey-ldo1/`，三条均通过、DRC 新增阻断 0，模型耗时 4.7 / 43.2 / 9.1 s。

| 工程（commit） | 规模 | 换型 | 记录级 / 重绑 | 编辑器 DRC（基线→改后→重绑后） | 总耗时 |
| --- | --- | --- | --- | --- | --- |
| `klxf/STM32Ruler_Demo.eprj3`（`b8485fc`） | 3 文件、13,799 条记录、64 颗器件、49 个网络、394 条焊盘网络 | U1 `STM32F103C8T6 → GD32F103C8T6` | 2 行 / 7 行 + 6 份文档（两端各 `FOOTPRINT` 183 + `SYMBOL` 250 + `DEVICE` 2） | 151→151→151（新增阻断 0 / 警告 0；存量 151 条 Clearance） | 168.7 s |
| `iyangming/esp32-music-player`（`dedf86c`） | 8 文件、24,057 条记录、122 颗器件、53 个网络、331 条焊盘网络 | U4 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | 3 行 / 28 行 + 6 份文档（两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2） | 2→2（新增阻断 0 / 警告 1、消除 1）→2（0 / 0） | 242.1 s |
| `dfsmhfj/RealPassKeyBand`（`a60aec0`） | 2 文件、12,216 条记录、100 颗器件、53 个网络、269 条焊盘网络 | LDO1 `ME6211C33M5G-N → LP5907MFX-3.3/NOPB` | 1 行 / 6 行 + 6 份文档（两端各 `FOOTPRINT` 61 + `SYMBOL` 37 + `DEVICE` 2） | 5→5→5（0 / 0；存量 `SHOWDANDLING`、`CHECKFLOATPIN`、`Import Changes`） | 131.9 s |

- 三者均 `passed=true`、`scope=metadata-only+library-rebind`、`format validate` 新增错误 0、残留旧器件引用 0；总耗时主要花在编辑器 DRC 采集上。
- 真实模型端到端（三条）：DeepSeek `deepseek-v4-pro` 4.68 s（tokens 7,387）、Qwen `qwen3.8-max` 43.22 s（tokens 12,873，含推理 1,856）、Kimi `kimi-k3` 9.09 s（tokens 8,882），三条均 `passed=true`、重绑 `applied`、DRC 新增阻断 0、残留 0。
- 换封装试切（STM32Ruler 输出副本）：切到目标封装 `f61ba303f9c38aca` 后 DRC 151 → 195（+44 条 `Clearance Error/copperThickness1oz`），阶段按设计拒绝并回滚。自动布线（3V3）作业 69.7 s `completed` 且 DRC 151→151；全部网络 34 s `completed`，因板子原已布通未新增走线。`importChanges({force:true})` 实测不消除 `Import Changes` 存量告警。原始结果在 `docs/evidence/post-stages/`。

## 4. 局限

- 真实模型只验证了三条正常路径（DeepSeek / Qwen / Kimi 各一），未在更多工程/更复杂诉求上统计计划一次通过率。

- 对照只陈述官方文档流程与本工具实测指标，不做人工耗时对照，也不据此得出人工与工具的快慢比较。
- 人工在 GUI 中同样可以正确完成 pin-to-pin 替换并保留布局；本工具的增量价值在于约束前置、确定性复验、逐行凭证、回滚与可重复执行，而不是替代编辑器的全部功能。
- 本工具的重绑只覆盖已验证的 pin 兼容替换，并且符号图形沿用原器件；如果目标器件需要不同的符号图形或不同封装，当前实现不会自动重绘/重布线。
- 原理图嵌入了目标库的 `FOOTPRINT` 文档（工程内已有同名则复用），但 PCB 仍保留原封装文档与引用：这是实测下为了避免新库封装与板上走线/铜区不匹配新增 `Clearance Error` 的取舍，不是完整的「从库更新封装」流程。
- 编辑器 DRC 的结论只相对于其基线成立：三个真实工程基线分别带 151 / 2 / 5 条存量问题，本工具只保证换型没有新增阻断项，不保证整板通过 DRC。
- 自动布线只在 STM32Ruler 上验证了作业完成与保存，未验证其他板子的布通率/布线质量；换封装试切在 STM32Ruler 上被 DRC 门控拒绝，未找到可安全换 PCB 封装并保留的工程样本。

## 来源（检索日期 2026-12-20）

- 嘉立创EDA专业版：器件管理器（PCB）<https://prodocs.easyeda.com/cn/pcb/tools-device-manager/index.html>
- 嘉立创EDA专业版：器件管理器（原理图）<https://prodocs.easyeda.com/cn/schematic/tools-device-manager/>
- 嘉立创EDA专业版：更新 PCB 到原理图 <https://prodocs.lceda.cn/cn/pcb/design-update-pcb-to-schematic/>
- 嘉立创EDA专业版：器件（模板机制、属性面板说明）<https://prodocs.lceda.cn/cn/schematic/place-device>
- KiCad 9.0 参考手册（符号字段表、Change Symbol、Update PCB from Schematic）<https://docs.kicad.org/9.0/en/eeschema/eeschema.html>
- KiCad 9.0 文档源：pcbnew_schematic_to_pcb.adoc（按 UUID 链接与删除重加符号的影响）<https://sources.debian.org/src/kicad/9.0.8%2Bdfsg-1~bpo13%2B1/doc/src/pcbnew/pcbnew_schematic_to_pcb.adoc>
- Altium Designer：管理原理图和 PCB 之间的设计变更（ECO Validate/Execute）<https://www.altium.com/cn/documentation/altium-designer/sch-pcb>
- Altium 365：替换已放置的元件（单个 Replace 与 ActiveBOM 批量 ECO）<https://my.altium365.com.cn/altium-365/getting-started/replacing-placed-components>
- Altium Designer：Parameter Manager / 操作原理图库 <https://techlib.altium.com.cn/docs/ad/altium-designer/schematic-libraries/index.html>
- Altium Designer：Updating Components from Database and File-based Libraries <https://www.altium.com/documentation/altium-designer/schematic/updating-components-database-file-based-libraries>
