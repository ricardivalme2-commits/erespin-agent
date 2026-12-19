# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-19T08:01:42.983Z → 2026-12-19T08:01:50.469Z（7486 ms）
- 模型：openai / deepseek-flash
- 结论：**记录级元数据改版复验通过（非完整换型完成）**
- 改版范围：记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 MCU U1 由 CH32V203C8T6 原位替换为引脚兼容的 STM32F103C8T6，其余器件、板框、叠层、网络、位号、器件位置与已布线保持不变。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "按用户诉求更换主控型号；档案中 STM32F103C8T6 与 CH32V203C8T6 同为 LQFP-48、引脚与信号定义一致（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），且列入已验证替换清单（pin-to-pin）；工程网络名集合中已包含上述全部信号，因此无需改动网络、器件位置或已布线，可在同一 designator U1 上同步更新 PCB 与原理图两个条目。"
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
    "原理图符号库与 PCB 封装（LQFP-48_7x7mm_P0.5mm）需与 STM32F103C8T6 的引脚编号/焊盘映射逐脚核对，引脚兼容性结论依赖档案中的已验证替换清单，仍需人工确认一次。",
    "CH32V203C8T6 与 STM32F103C8T6 的指令集与工具链不同，既有固件不可直接烧录运行，必须重新编译适配；SWD 调试通过 SWDIO/SWCLK 的网络名保持不变，但调试固件与下载配置需同步更新。",
    "BOOT0 下拉电阻 R1（10k）以及 NRST、OSC_IN、OSC_OUT 的既有网络连接需确认在 STM32F103 上仍满足启动模式与时钟配置要求；USB_DM、USB_DP 的网络对应关系也需确认。",
    "U2（ME6211C33M5G，3.3V LDO）的供电能力以及 C1（100nF）的去耦配置需按 STM32F103 的电流与去耦需求复核，必要时另行提出器件变更；本次不改动该部分。",
    "换型后物料清单与丝印文字（U1 的 value/MPN/LCSC，STM32F103C8T6 对应 LCSC C8734）需要更新，并保持 PCB 与原理图两个域上的 U1 型号一致。",
    "同一 designator U1 在 pcb 与 sch 两个域各有一条记录，本计划仅一条 replacement，要求执行层对两个域同步应用，避免出现型号不一致。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 按用户诉求更换主控型号；档案中 STM32F103C8T6 与 CH32V203C8T6 同为 LQFP-48、引脚与信号定义一致（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），且列入已验证替换清单（pin-to-pin）；工程网络名集合中已包含上述全部信号，因此无需改动网络、器件位置或已布线，可在同一 designator U1 上同步更新 PCB 与原理图两个条目。 |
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
- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：通过
- 残留旧器件引用检查（不阻断）：3 项残留——仅元数据改名：器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC；本检查不阻断写入。
  - U1（sch）的 partId 仍指向旧器件：`CH32V203C8T6.1`
  - U1（sch）的 symbol 仍指向旧器件：`0000000000000014`
  - U1（sch）的 device 仍指向旧器件：`000000000000001e`
