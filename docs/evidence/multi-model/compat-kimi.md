# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T14:49:50.246Z → 2026-12-18T14:50:00.658Z（10412 ms）
- 模型：openai / kimi-k3
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 换型为档案内引脚兼容的 STM32F103C8T6，保留全部已验证约束与既有布局布线",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "同为 LQFP-48 封装且信号集完全一致（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），已验证为 pin-to-pin 可直接换型，无需改动位置、角度与已布线"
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
    "STM32F103C8T6 为 ARM Cortex-M3 内核，原 CH32V203 的 RISC-V 固件不可直接烧录，需人工重新移植/编译固件",
    "请人工复核原理图与 PCB 两侧 U1 的器件属性（MPN/LCSC 由 C2977777 更新为 C8734）已同步",
    "USB 与 8MHz 晶振（OSC_IN/OSC_OUT）匹配参数按 STM32F103 数据手册人工复核一次",
    "BOOT0 上下拉与 NRST 复位外围虽引脚一致，仍建议人工确认电平与时序满足 STM32F103 要求"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 同为 LQFP-48 封装且信号集完全一致（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），已验证为 pin-to-pin 可直接换型，无需改动位置、角度与已布线 |
| `sch/Main/P1.esch2` | 9 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"C...` → `{"parentId":"0000000000000001","key":"Manufacturer Part","value":"S...` | Manufacturer Part |
| `sch/Main/P1.esch2` | 11 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `sch/Main/P1.esch2` | 12 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |
| `sch/Main/P1.esch2` | 14 | schematic-bom-attr | `{"parentId":"0000000000000001","key":"DeviceName","value":"CH32V203...` → `{"parentId":"0000000000000001","key":"DeviceName","value":"STM32F10...` | DeviceName |
| `pcb/Board1.epcb2` | 19 | pcb-component | `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` → `{"partitionId":null,"groupId":"","layerId":1,"locked":false,"zIndex...` | 三端联动 |
| `pcb/Board1.epcb2` | 21 | pcb-attr | `{"parentId":"0000000000000001","key":"Supplier Part","value":"C2977...` → `{"parentId":"0000000000000001","key":"Supplier Part","value":"C8734...` | Supplier Part |
| `pcb/Board1.epcb2` | 22 | pcb-attr | `{"parentId":"0000000000000001","key":"Value","value":"CH32V203C8T6"...` → `{"parentId":"0000000000000001","key":"Value","value":"STM32F103C8T6...` | Value |

## 3. 闭环复验

- 官方 `lceda-pro format validate`：2 个记录流文件，全部通过（mode=live；该校验只验证单文档格式，不交叉验证器件库引用）
- 约束锁定断言：通过（8 行授权改动，0 条违规）
- 网表保留检查：通过（新增 0 / 丢失 0）
- BOM 一致性：通过
- 残留旧器件引用检查（不阻断）：1 项残留——仅元数据改名：器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC；本检查不阻断写入。
  - U1（sch）的 partId 仍指向旧器件：`CH32V203C8T6.1`
