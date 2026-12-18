# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T08:21:57.176Z → 2026-12-18T08:22:02.652Z（5476 ms）
- 模型：openai / deepseek-flash
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 原位替换为 STM32F103C8T6（同封装 LQFP-48 引脚对引脚兼容），不改动板框、叠层、网络、位号、已布线与器件位置。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "已验证档案中 pin-to-pin 可直换：同为 LQFP-48、引脚分布一致，信号集（VDD、VSS、NRST、BOOT0、OSC_IN、OSC_OUT、USART1_TX、USART1_RX、SWDIO、SWCLK、USB_DM、USB_DP）完全对应现有网络名，无需改焊盘网络或走线；仅替换器件型号与供应商料号 C2977777 改为 C8734。"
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
    "工程摘要中位号 U1 在 PCB 与 SCH 两个域各出现一条记录，两条记录均需同步换型，需人工确认两域版本一致后再提交。",
    "换型后器件供应商料号由 C2977777 变更为 C8734，需人工核对 BOM/贴片清单与库存，避免混料。",
    "CH32V203 与 STM32F103 虽然引脚兼容，但内核架构与启动配置不同：需人工复核固件是否按 STM32F103 重新编译，以及 BOOT0 上下拉、NRST 复位电路、外部晶振与 USB 匹配电阻是否满足 STM32 数据手册要求。",
    "现有网络名 BOOT0、NRST、OSC_IN、OSC_OUT、SWDIO、SWCLK、USB_DM、USB_DP 与两颗芯片引脚定义一致，但换型后仍建议对该 8 个网络做一次引脚级复核以确认封装库焊盘映射无误。",
    "本次仅提议换料，未提议任何引脚重映射（pinRemap 为空）与参数重算（recompute 为空）；若实际采用的封装库引脚号与默认 STM32F103 库不一致，需人工另行处理。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 已验证档案中 pin-to-pin 可直换：同为 LQFP-48、引脚分布一致，信号集（VDD、VSS、NRST、BOOT0、OSC_IN、OSC_OUT、USART1_TX、USART1_RX、SWDIO、SWCLK、USB_DM、USB_DP）完全对应现有网络名，无需改焊盘网络或走线；仅替换器件型号与供应商料号 C2977777 改为 C8734。 |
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
