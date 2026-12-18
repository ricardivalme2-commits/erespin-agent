# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T16:08:44.858Z → 2026-12-18T16:08:50.064Z（5206 ms）
- 模型：openai / deepseek-flash
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 原位替换为 STM32F103C8T6，采用同封装引脚兼容型号，保留既有板框、叠层、网络、位号、器件位置角度与全部已布线。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "LQFP-48 同封装引脚兼容（NRST/BOOT0/OSC_IN/OSC_OUT/USART1/SWD/USB 信号一致），可直接原位换型，保持网络名与已布线不变；物料由 C2977777 对应改为 C8734。"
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
    "U1 同时存在于 PCB 与 SCH 两个域，需在两份文档同步替换型号属性（料号由 C2977777 变为 C8734），避免 BOM 与装配不一致。",
    "CH32V203 与 STM32F103 虽引脚兼容，但固件时钟树、RCC 配置、USB 外设与调试接口初始化需按 STM32F103 重新编译验证，不属于本次版图改动范围。",
    "需人工复核 OSC_IN/OSC_OUT 晶振匹配电容、BOOT0 下拉与 NRST 复位电路参数在 STM32F103 上仍满足要求。",
    "需复核 3V3 电源去耦与 LDO（U2 ME6211C33M5G）供电余量是否满足 STM32F103C8T6 电流需求。",
    "若后续更换其他兼容 MCU（如 GD32F103C8T6），其 USART1 默认引脚位置需按实际器件手册确认，本次不采用。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | LQFP-48 同封装引脚兼容（NRST/BOOT0/OSC_IN/OSC_OUT/USART1/SWD/USB 信号一致），可直接原位换型，保持网络名与已布线不变；物料由 C2977777 对应改为 C8734。 |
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
- 网表保留检查（器件-焊盘-网络完整映射）：通过（新增网络 0 / 丢失网络 0；焊盘映射差异 0 处）
- 焊盘重映射落实检查：通过（裁决要求 0 处，逐条恰好执行一次）
- BOM 双端一致性（原理图/PCB）：通过
- 残留旧器件引用检查（不阻断）：3 项残留——仅元数据改名：器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC；本检查不阻断写入。
  - U1（sch）的 partId 仍指向旧器件：`CH32V203C8T6.1`
  - U1（sch）的 symbol 仍指向旧器件：`0000000000000014`
  - U1（sch）的 device 仍指向旧器件：`000000000000001e`
