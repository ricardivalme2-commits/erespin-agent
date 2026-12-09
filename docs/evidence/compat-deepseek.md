# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-09T03:34:11.925Z → 2026-12-09T03:34:18.687Z（6762 ms）
- 模型：openai / deepseek-flash
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 精准替换为 STM32F103C8T6，并保留现有板框、叠层、网络、位号、器件位置角度与已布线。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "已验证为同封装 LQFP-48 且引脚分布兼容的 pin-to-pin 替代，可在不改变布局布线的条件下完成主控换型。"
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
    "U1 同时存在于 PCB 与原理图文档中，需确认两域型号、封装 LQFP-48、符号引脚映射同步更新且一致。",
    "需人工复核 STM32F103C8T6 的 VDD/VSS、NRST、BOOT0、OSC_IN/OSC_OUT、SWDIO/SWCLK、USART1、USB_DM/USB_DP 与现有网络连接完全对应。",
    "需确认原理图符号与 PCB 封装库中 STM32F103C8T6 的引脚编号和 CH32V203C8T6 完全一致，避免隐藏引脚定义差异。",
    "需复核固件工程、启动配置、时钟树、USB 与 USART1 外设配置是否适配 STM32F103C8T6。",
    "需确认供应链料号由 C2977777 切换为 C8734，并更新 BOM 与贴片文件。",
    "换型不应改动板框、叠层、网络名集合、位号集合、器件位置角度及已布好的线，需在改版后做 DRC 与网络连通性复核。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 已验证为同封装 LQFP-48 且引脚分布兼容的 pin-to-pin 替代，可在不改变布局布线的条件下完成主控换型。 |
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
