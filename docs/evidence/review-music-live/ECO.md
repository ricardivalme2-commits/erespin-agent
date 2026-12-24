# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：将 U4 的 3.3V LDO 换成 LP5907MFX-3.3/NOPB
- 执行时间：2026-12-24T08:19:57.515Z → 2026-12-24T08:24:39.463Z（281948 ms）
- 模型：未启用（使用预置 ChangePlan）
- 完成状态：`eda-checked`
- 官方格式检查：已完成，编辑器 ERC/DRC：已完成增量检查
- 电气签核仍需人工复核及必要的实板测试。
- 结论：**记录级元数据改版与器件库重绑复验通过**
- 改版范围：记录级元数据 + 器件库重绑（嵌入目标器件的 DEVICE 文档；SYMBOL 文档沿用原符号图形以保证原理图连线位置不变，仅克隆文档并改写 partId）

## 1. 模型提议与内核裁决

```json
{
  "intent": "将 U4 的 3.3V LDO 更换为低噪声且引脚兼容的 LP5907MFX-3.3/NOPB，保持其余设计不变",
  "replacements": [
    {
      "designator": "U4",
      "from": "ME6211C33M5G-N",
      "to": "LP5907MFX-3.3/NOPB",
      "reason": "用户指定低噪声替代；两者均为 SOT-23-5、3.3V 输出且引脚兼容，保留原布局与网络"
    }
  ],
  "preserve": [
    "boardOutline",
    "layers",
    "netNames",
    "traces",
    "positions",
    "designators"
  ],
  "risks": [
    "LP5907MFX-3.3/NOPB 最大输出电流为 0.25A，低于原器件 0.5A，需确认 3.3V 轨负载电流余量",
    "LP5907 输入电压上限为 5.5V，需确认 VIN 或输入电源不超过该范围",
    "LP5907 具有输出放电特性且对输出电容有要求，需复核使能与输出电容兼容性"
  ]
}
```

- 裁决结果：接受
- 提示：
  - U4: 输入电压范围 2V–6V → 2.2V–5.5V，需确认上级供电落在新范围内
  - U4: 最大输出电流由 0.5A 降至 0.25A，需确认负载电流不超过 0.25A
  - U4: 工作温度范围由 -40–150°C 收窄为 -40–125°C，需确认实际环境温度
  - U4: 目标标注 输出放电（源器件档案未标注或没有），需确认 EN 驱动与关断时序
  - U4: VOUT 网络 3V3 上 PCB 电容合计 0µF（C7=?、C8=?、C9=?、C10=?、C12=?、C14=?、C15=?、C16=?、C17=?、C18=?），低于 LP5907MFX-3.3/NOPB 要求的 ≥ 1µF，需调整输出电容（设计提示，不阻断）
- 引脚信号核验：
  - U4: ME6211C33M5G-N → LP5907MFX-3.3/NOPB，核验 5 个信号
- 电气约束核验（依据档案标称值，不替代数据手册复核）：
  - ✓ U4 [output-voltage] 输出电压 3.3V 与板载网络 3V3 一致
  - ✓ U4 [input-range] U4: 输入电压范围 2V–6V → 2.2V–5.5V，需确认上级供电落在新范围内
  - ✓ U4 [output-current] U4: 最大输出电流由 0.5A 降至 0.25A，需确认负载电流不超过 0.25A
  - ✓ U4 [temperature-range] U4: 工作温度范围由 -40–150°C 收窄为 -40–125°C，需确认实际环境温度
  - — U4 [dropout-compare] ME6211C33M5G-N 或 LP5907MFX-3.3/NOPB 档案未提供标称压差，未比较
  - — U4 [dropout-headroom] 未能从 U4 的 VIN 网络（VIN） 解析输入电压，未校验压差余量（需输入 ≥ 3.42V）
  - ✓ U4 [quiescent-current] 静态电流 60µA → 12µA
  - ✓ U4 [psrr] PSRR 70dB → 82dB
  - ✓ U4 [output-noise] 输出噪声 50µVrms → 10µVrms
  - ✓ U4 [enable-behavior] U4: 目标标注 输出放电（源器件档案未标注或没有），需确认 EN 驱动与关断时序
  - ✗ U4 [output-cap] U4: VOUT 网络 3V3 上 PCB 电容合计 0µF（C7=?、C8=?、C9=?、C10=?、C12=?、C14=?、C15=?、C16=?、C17=?、C18=?），低于 LP5907MFX-3.3/NOPB 要求的 ≥ 1µF，需调整输出电容（设计提示，不阻断）

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Schematic1_1/P8.esch2` | 861 | schematic-bom-attr | `{"x":null,"y":null,"rotation":null,"color":null,"fontFamily":null,"...` → `{"x":null,"y":null,"rotation":null,"color":null,"fontFamily":null,"...` | Supplier Part |
| `sch/Schematic1_1/P8.esch2` | 863 | schematic-bom-attr | `{"x":null,"y":null,"rotation":null,"color":null,"fontFamily":null,"...` → `{"x":null,"y":null,"rotation":null,"color":null,"fontFamily":null,"...` | Manufacturer Part |
| `pcb/PCB1.epcb2` | 3481 | pcb-component | `{"partitionId":"","groupId":0,"layerId":1,"x":2480.315,"y":1614.173...` → `{"partitionId":"","groupId":0,"layerId":1,"x":2480.315,"y":1614.173...` | 三端联动 |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：8 个记录流文件，全部通过（mode=live；新增错误 0，继承基线错误 4；该校验只验证单文档格式，不交叉验证器件库引用）
- 约束锁定断言：通过（3 行授权改动，0 条违规）
- 网表保留检查（器件-焊盘-网络完整映射）：通过（新增网络 0 / 丢失网络 0；焊盘映射差异 0 处）
- 焊盘重映射落实检查：通过（裁决要求 0 处，逐条恰好执行一次）
- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：通过
- 残留旧器件引用检查（不阻断）：无残留——换型位号的 partId、Symbol、Device 引用均已指向目标器件或新文档，没有残留旧器件引用。
- 器件库重绑（--rebind-library）：已完成
  - U4 → LP5907MFX-3.3/NOPB（C80670）：改动 28 行，新增文档 FOOTPRINT@sch/Schematic1_1/P8.esch2（61 行）、SYMBOL@sch/Schematic1_1/P8.esch2（37 行）、DEVICE@sch/Schematic1_1/P8.esch2（2 行）、SYMBOL@pcb/PCB1.epcb2（37 行）、FOOTPRINT@pcb/PCB1.epcb2（61 行）、DEVICE@pcb/PCB1.epcb2（2 行）
  - 重绑语义复验：通过（仅目标位号器件字段变化与新增 SYMBOL/DEVICE/原理图目标 FOOTPRINT 文档；PCB 原封装、网络、焊盘、位置、板框不变）
  - 重绑后编辑器 ERC/DRC：通过（基线 2 条、重绑后 2 条、新增阻断 0 条、新增警告 0 条）
- 编辑器 ERC/DRC 增量检查：通过（基线 2 条、改后 2 条、新增阻断 0 条、新增警告 1 条、消除 1 条；存量未变 1 条（非本次引入，仅增量比较））
  - 存量基线分类：pcb:Netlist Error/Import Changes×1；不改写未授权记录去消除
  - ⚠️ 新增警告（不阻断）[sch] warn (ATTRMATCHCODE)
