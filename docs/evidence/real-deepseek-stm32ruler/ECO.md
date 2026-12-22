# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 从 STM32F103C8T6 换成引脚兼容的 GD32F103C8T6，其余器件、网络、布局都保持不变
- 执行时间：2026-12-22T17:41:55.066Z → 2026-12-22T17:44:39.829Z（164763 ms）
- 模型：openai / deepseek-v4-pro
- 结论：**记录级元数据改版与器件库重绑复验通过**
- 改版范围：记录级元数据 + 器件库重绑（嵌入目标器件的 DEVICE 文档；SYMBOL 文档沿用原符号图形以保证原理图连线位置不变，仅克隆文档并改写 partId）

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 从 STM32F103C8T6 更换为引脚兼容的 GD32F103C8T6，其余器件、网络、布局保持不变",
  "replacements": [
    {
      "designator": "U1",
      "from": "STM32F103C8T6",
      "to": "GD32F103C8T6",
      "reason": "同 LQFP-48 封装与 STM32F103 引脚定义一致，可直接换型；固件需按目标厂商外设/时钟差异重新编译验证"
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
    "GD32F103C8T6 供电电压范围为 2.6V-3.6V，需确认板内 3V3 轨满足此范围",
    "固件需针对 GD32 的时钟树和外设差异重新编译验证",
    "若使用 USB 或模拟外设，需确认电气参数与引脚功能兼容"
  ]
}
```

- 裁决结果：接受
- 提示：
  - U1: 供电范围由 2V–3.6V 收窄为 2.6V–3.6V，需确认板载供电与上下限余量
- 引脚信号核验：
  - U1: STM32F103C8T6 → GD32F103C8T6，核验 12 个信号
- 电气约束核验（依据档案标称值，不替代数据手册复核）：
  - ✓ U1 [supply-rail] 板载网络 3V3 为 3.3V，在 GD32F103C8T6 标称供电范围 2.6V–3.6V 内
  - ✓ U1 [supply-range] U1: 供电范围由 2V–3.6V 收窄为 2.6V–3.6V，需确认板载供电与上下限余量
  - ✓ U1 [temperature-range] 工作温度范围 -40–85°C 覆盖原范围
  - ✓ U1 [cpu-core] 内核架构一致（ARM Cortex-M3）
  - ✓ U1 [max-frequency] 最大主频 72MHz → 108MHz
  - ✓ U1 [memory] U1: 片上存储 Flash 64KB → 64KB、RAM 20KB → 20KB

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Ruler1/P1.esch2` | 2595 | schematic-component | `{"partId":"STM32F103C8T6.1","x":585,"y":405,"rotation":0,"isMirror"...` → `{"partId":"STM32F103C8T6.1","x":585,"y":405,"rotation":0,"isMirror"...` | 同 LQFP-48 封装与 STM32F103 引脚定义一致，可直接换型；固件需按目标厂商外设/时钟差异重新编译验证 |
| `pcb/Ruler1.epcb2` | 3710 | pcb-component | `{"partitionId":"","groupId":0,"layerId":1,"x":2953.4552,"y":525,"an...` → `{"partitionId":"","groupId":0,"layerId":1,"x":2953.4552,"y":525,"an...` | 三端联动 |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：3 个记录流文件，全部通过（mode=live；新增错误 0，继承基线错误 161；该校验只验证单文档格式，不交叉验证器件库引用）
- 约束锁定断言：通过（2 行授权改动，0 条违规）
- 网表保留检查（器件-焊盘-网络完整映射）：通过（新增网络 0 / 丢失网络 0；焊盘映射差异 0 处）
- 焊盘重映射落实检查：通过（裁决要求 0 处，逐条恰好执行一次）
- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：通过
- 残留旧器件引用检查（不阻断）：无残留——换型位号的 partId、Symbol、Device 引用均已指向目标器件或新文档，没有残留旧器件引用。
- 器件库重绑（--rebind-library）：已完成
  - U1 → GD32F103C8T6（C77994）：改动 7 行，新增文档 FOOTPRINT@sch/Ruler1/P1.esch2（183 行）、SYMBOL@sch/Ruler1/P1.esch2（250 行）、DEVICE@sch/Ruler1/P1.esch2（2 行）、SYMBOL@pcb/Ruler1.epcb2（250 行）、FOOTPRINT@pcb/Ruler1.epcb2（183 行）、DEVICE@pcb/Ruler1.epcb2（2 行）
  - 重绑语义复验：通过（仅目标位号器件字段变化与新增 SYMBOL/DEVICE/原理图目标 FOOTPRINT 文档；PCB 原封装、网络、焊盘、位置、板框不变）
  - 重绑后编辑器 ERC/DRC：通过（基线 151 条、重绑后 151 条、新增阻断 0 条、新增警告 0 条）
- 编辑器 ERC/DRC 增量检查：通过（基线 151 条、改后 151 条、新增阻断 0 条、新增警告 0 条、消除 0 条；存量未变 151 条（非本次引入，仅增量比较））
  - 存量基线分类：pcb:Clearance Error/copperThickness1oz×151；不改写未授权记录去消除
