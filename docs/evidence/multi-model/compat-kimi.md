# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T14:33:27.155Z → 2026-12-18T14:33:38.254Z（11099 ms）
- 模型：openai / kimi-k3
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 记录级换型为 STM32F103C8T6，保留全部已验证约束",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "STM32F103C8T6 与原型号同为 LQFP-48 封装，且已验证为 pin-to-pin 直接换型（同封装同引脚分布），信号集 VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP 完全覆盖现有网络，无需改动布局布线",
      "reason_detail": null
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
    "STM32F103C8T6 为 ARM Cortex-M3 内核，原 CH32V203 为 RISC-V 内核，固件需重新编译并适配外设库（标准库/HAL），需人工复核软件层面",
    "两者 Flash/RAM 容量均为 64KB/20KB 量级但启动文件与链接脚本不同，需人工确认固件工程配置",
    "BOOT0 启动方式与系统存储器 Bootloader 协议存在差异，量产烧录流程需复核",
    "USB 外设寄存器不兼容，若使用 USB 功能需更换对应驱动栈",
    "换型后需由确定性档案裁决焊盘映射，人工复核封装焊盘与原理图符号引脚对应关系",
    "供货与 LCSC 料号由 C2977777 变更为 C8734，BOM 需同步更新"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | STM32F103C8T6 与原型号同为 LQFP-48 封装，且已验证为 pin-to-pin 直接换型（同封装同引脚分布），信号集 VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP 完全覆盖现有网络，无需改动布局布线 |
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
