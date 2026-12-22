# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把 LDO1 从 ME6211C33M5G-N 换成引脚兼容的低噪声替代 LP5907MFX-3.3/NOPB
- 执行时间：2026-12-22T16:33:05.174Z → 2026-12-22T16:35:17.025Z（131851 ms）
- 模型：未启用（使用预置 ChangePlan）
- 结论：**记录级元数据改版与器件库重绑复验通过**
- 改版范围：记录级元数据 + 器件库重绑（嵌入目标器件的 DEVICE 文档；SYMBOL 文档沿用原符号图形以保证原理图连线位置不变，仅克隆文档并改写 partId）

## 1. 模型提议与内核裁决

```json
{
  "intent": "把 LDO1 从 ME6211C33M5G-N 换成引脚兼容的低噪声替代 LP5907MFX-3.3/NOPB",
  "replacements": [
    {
      "designator": "LDO1",
      "from": "ME6211C33M5G-N",
      "to": "LP5907MFX-3.3/NOPB",
      "reason": "SOT-23-5 pin-to-pin 替代"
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
  "risks": []
}
```

- 裁决结果：接受
- 提示：
  - LDO1: 输入电压范围 2V–6V → 2.2V–5.5V，需确认上级供电落在新范围内
  - LDO1: 最大输出电流由 0.5A 降至 0.25A，需确认负载电流不超过 0.25A
  - LDO1: 工作温度范围由 -40–150°C 收窄为 -40–125°C，需确认实际环境温度
  - LDO1: 目标标注 输出放电（源器件档案未标注或没有），需确认 EN 驱动与关断时序
  - LDO1: VOUT 网络 VCC 上 PCB 电容合计 0µF（C4=?、C10=?、C5=?、C6=?、C15=?、C16=?、C17=?、C18=?、C19=?、C20=?、C21=?、C22=?），低于 LP5907MFX-3.3/NOPB 要求的 ≥ 1µF，需调整输出电容（设计提示，不阻断）
- 引脚信号核验：
  - LDO1: ME6211C33M5G-N → LP5907MFX-3.3/NOPB，核验 5 个信号
- 电气约束核验（依据档案标称值，不替代数据手册复核）：
  - ✓ LDO1 [output-voltage] 输出电压 3.3V 与板载网络 VCC 一致
  - ✓ LDO1 [input-range] LDO1: 输入电压范围 2V–6V → 2.2V–5.5V，需确认上级供电落在新范围内
  - ✓ LDO1 [output-current] LDO1: 最大输出电流由 0.5A 降至 0.25A，需确认负载电流不超过 0.25A
  - ✓ LDO1 [temperature-range] LDO1: 工作温度范围由 -40–150°C 收窄为 -40–125°C，需确认实际环境温度
  - — LDO1 [dropout-compare] ME6211C33M5G-N 或 LP5907MFX-3.3/NOPB 档案未提供标称压差，未比较
  - — LDO1 [dropout-headroom] 未能从 LDO1 的 VIN 网络（BAT+） 解析输入电压，未校验压差余量（需输入 ≥ 3.42V）
  - ✓ LDO1 [quiescent-current] 静态电流 60µA → 12µA
  - ✓ LDO1 [psrr] PSRR 70dB → 82dB
  - ✓ LDO1 [output-noise] 输出噪声 50µVrms → 10µVrms
  - ✓ LDO1 [enable-behavior] LDO1: 目标标注 输出放电（源器件档案未标注或没有），需确认 EN 驱动与关断时序
  - ✗ LDO1 [output-cap] LDO1: VOUT 网络 VCC 上 PCB 电容合计 0µF（C4=?、C10=?、C5=?、C6=?、C15=?、C16=?、C17=?、C18=?、C19=?、C20=?、C21=?、C22=?），低于 LP5907MFX-3.3/NOPB 要求的 ≥ 1µF，需调整输出电容（设计提示，不阻断）

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `pcb/PCB1.epcb2` | 2880 | pcb-component | `{"partitionId":"","groupId":0,"layerId":1,"x":985,"y":-995,"angle":...` → `{"partitionId":"","groupId":0,"layerId":1,"x":985,"y":-995,"angle":...` | 三端联动 |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：2 个记录流文件，全部通过（mode=live；新增错误 0，继承基线错误 9；该校验只验证单文档格式，不交叉验证器件库引用）
- 约束锁定断言：通过（1 行授权改动，0 条违规）
- 网表保留检查（器件-焊盘-网络完整映射）：通过（新增网络 0 / 丢失网络 0；焊盘映射差异 0 处）
- 焊盘重映射落实检查：通过（裁决要求 0 处，逐条恰好执行一次）
- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：通过
- 残留旧器件引用检查（不阻断）：无残留——换型位号的 partId、Symbol、Device 引用均已指向目标器件或新文档，没有残留旧器件引用。
- 器件库重绑（--rebind-library）：已完成
  - LDO1 → LP5907MFX-3.3/NOPB（C80670）：改动 6 行，新增文档 FOOTPRINT@sch/Schematic1/P1.esch2（61 行）、SYMBOL@sch/Schematic1/P1.esch2（37 行）、DEVICE@sch/Schematic1/P1.esch2（2 行）、SYMBOL@pcb/PCB1.epcb2（37 行）、FOOTPRINT@pcb/PCB1.epcb2（61 行）、DEVICE@pcb/PCB1.epcb2（2 行）
  - 重绑语义复验：通过（仅目标位号器件字段变化与新增 SYMBOL/DEVICE/原理图目标 FOOTPRINT 文档；PCB 原封装、网络、焊盘、位置、板框不变）
  - 重绑后编辑器 ERC/DRC：通过（基线 5 条、重绑后 5 条、新增阻断 0 条、新增警告 0 条）
- 编辑器 ERC/DRC 增量检查：通过（基线 5 条、改后 5 条、新增阻断 0 条、新增警告 0 条、消除 0 条；存量未变 5 条（非本次引入，仅增量比较））
  - 存量基线分类：sch:warn/SHOWDANDLING×3、sch:warn/CHECKFLOATPIN×1、pcb:Netlist Error/Import Changes×1；不改写未授权记录去消除
