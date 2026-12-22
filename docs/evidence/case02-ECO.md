# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6
- 执行时间：2026-12-22T16:44:49.757Z → 2026-12-22T16:45:47.494Z（57737 ms）
- 模型：未启用（使用预置 ChangePlan）
- 结论：**记录级元数据改版复验通过（非完整换型完成）**
- 改版范围：记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC

## 1. 模型提议与内核裁决

```json
{
  "intent": "把主控 U1 从 CH32V203C8T6 换成 Pin-to-Pin 的 STM32F103C8T6，保留全部已验证约束",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "供应链多源备货，同封装同引脚分布可直接换型"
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
    "换型后需在编辑器中复核器件符号与固件外设映射"
  ]
}
```

- 裁决结果：接受
- 提示：
  - U1: 内核架构由 RISC-V (QingKe V4B) 变为 ARM Cortex-M3，固件需按目标内核/外设重新移植并编译验证
  - U1: 最大主频由 144MHz 降至 72MHz，需确认时序与波特率余量
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号
- 电气约束核验（依据档案标称值，不替代数据手册复核）：
  - ✓ U1 [supply-rail] 板载网络 3V3 为 3.3V，在 STM32F103C8T6 标称供电范围 2V–3.6V 内
  - ✓ U1 [supply-range] 供电范围 2V–3.6V 覆盖原范围
  - ✓ U1 [temperature-range] 工作温度范围 -40–85°C 覆盖原范围
  - ✓ U1 [cpu-core] U1: 内核架构由 RISC-V (QingKe V4B) 变为 ARM Cortex-M3，固件需按目标内核/外设重新移植并编译验证
  - ✓ U1 [max-frequency] U1: 最大主频由 144MHz 降至 72MHz，需确认时序与波特率余量
  - ✓ U1 [memory] U1: 片上存储 Flash 64KB → 64KB、RAM 20KB → 20KB

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 供应链多源备货，同封装同引脚分布可直接换型 |
| `sch/Main/P1.esch2` | 9 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"C...` → `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"S...` | Manufacturer Part |
| `sch/Main/P1.esch2` | 11 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `sch/Main/P1.esch2` | 12 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |
| `sch/Main/P1.esch2` | 14 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"DeviceName","value":"CH32V203...` → `{"parentId":"0000000000000001","key":"DeviceName","value":"STM32F10...` | DeviceName |
| `pcb/Board1.epcb2` | 19 | pcb-component | `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` → `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` | 三端联动 |
| `pcb/Board1.epcb2` | 21 | pcb-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `pcb/Board1.epcb2` | 22 | pcb-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：2 个记录流文件，全部通过（mode=live；新增错误 0，继承基线错误 0；该校验只验证单文档格式，不交叉验证器件库引用）
- 约束锁定断言：通过（8 行授权改动，0 条违规）
- 网表保留检查（器件-焊盘-网络完整映射）：通过（新增网络 0 / 丢失网络 0；焊盘映射差异 0 处）
- 焊盘重映射落实检查：通过（裁决要求 0 处，逐条恰好执行一次）
- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：通过
- 残留旧器件引用检查（不阻断）：3 项残留——器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC。
  - U1（sch）的 partId 仍指向旧器件：`CH32V203C8T6.1`
  - U1（sch）的 symbol 仍指向旧器件：`0000000000000014`
  - U1（sch）的 device 仍指向旧器件：`000000000000001e`
- 编辑器 ERC/DRC 增量检查：通过（基线 3 条、改后 3 条、新增阻断 0 条、新增警告 0 条、消除 0 条；存量未变 3 条（非本次引入，仅增量比较））
  - 存量基线分类：sch:warn/SHOWFLOATING×1、sch:fatalError×1、pcb:Connection Error/Common×1；不改写未授权记录去消除
