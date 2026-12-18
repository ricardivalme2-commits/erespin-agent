# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T08:21:01.682Z → 2026-12-18T08:21:24.186Z（22504 ms）
- 模型：openai / kimi-k3
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 换型为档案内已验证的 pin-to-pin 替代料 STM32F103C8T6，保留全部已验证约束与现有布线",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "用户指定换型；availableDevices 含 STM32F103C8T6（LQFP-48，C8734），且 verifiedSubstitutions 确认 CH32V203C8T6 -> STM32F103C8T6 为 pin-to-pin 同封装同引脚分布，可直接换型，无需改动位置、焊盘网络与已布线"
    }
  ],
  "pinRemap": [],
  "recompute": [],
  "preserve": [
    "boardOutline",
    "layers",
    "netNames",
    "traces",
    "positions",
    "designators"
  ],
  "risks": [
    "U1 在 PCB 与原理图两个文档中均有记录，需确认两侧器件记录同步换型且位号不变",
    "换型后料号/供应商编号应变更为 STM32F103C8T6（C8734），请人工复核 BOM 与贴装信息",
    "CH32V203 为 RISC-V 内核、STM32F103 为 Cortex-M3，虽引脚兼容但固件不可直接沿用，需重新移植并烧录验证",
    "建议人工复核 BOOT0 上下拉、NRST 复位电路及 USB_DP 上拉在新主控下的电平与时序要求",
    "封装丝印与焊盘几何虽未变更，仍建议人工目视复核 LQFP-48 焊盘与 STM32F103C8T6 引脚1标识方向一致"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 用户指定换型；availableDevices 含 STM32F103C8T6（LQFP-48，C8734），且 verifiedSubstitutions 确认 CH32V203C8T6 -> STM32F103C8T6 为 pin-to-pin 同封装同引脚分布，可直接换型，无需改动位置、焊盘网络与已布线 |
| `sch/Main/P1.esch2` | 8 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Name","value":"={Value}","key...` → `{"parentId":"0000000000000001","key":"Name","value":"STM32F103C8T6"...` | Name |
| `sch/Main/P1.esch2` | 9 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"C...` → `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"S...` | Manufacturer Part |
| `sch/Main/P1.esch2` | 11 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `sch/Main/P1.esch2` | 12 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |
| `sch/Main/P1.esch2` | 14 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"DeviceName","value":"CH32V203...` → `{"parentId":"0000000000000001","key":"DeviceName","value":"STM32F10...` | DeviceName |
| `pcb/Board1.epcb2` | 19 | pcb-component | `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` → `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` | 三端联动 |
| `pcb/Board1.epcb2` | 21 | pcb-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `pcb/Board1.epcb2` | 22 | pcb-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：2 个记录流文件，全部通过
- 约束锁定断言：通过（9 行授权改动，0 条违规）
- 网表保留检查：通过（新增 0 / 丢失 0）
- BOM 一致性：通过
