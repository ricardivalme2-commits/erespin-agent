# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-19T07:26:44.207Z → 2026-12-19T07:26:51.750Z（7543 ms）
- 模型：openai / deepseek-flash
- 结论：**记录级元数据改版复验通过（非完整换型完成）**
- 改版范围：记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 MCU U1 由 CH32V203C8T6 精准换型为 STM32F103C8T6，LQFP-48 引脚兼容，其余器件与布线保持不变。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "两者同为 LQFP-48 封装，引脚定义一致，且信号集合完全匹配（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），已在 verifiedSubstitutions 中确认可直接 pin-to-pin 替换；换型后仍满足现有网络集合与已布线的连接关系，无需改动板框、叠层、器件位置角度及任何走线。LCSC 料号由 C2977777 更新为 C8734。"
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
    "工程摘要中 U1 同时存在 pcb 域与 sch 域两条记录，换型需同步更新两处的 device/mpn/lcsc/value 字段，请人工确认两域一致性，且本位号不可重复提交。",
    "本改版变更了主控指令集架构，固件必须改用 STM32F103C8T6 对应的 STD/HAL 库与时钟配置（最高 72MHz，原 CH32V203 可至 144MHz）重新编译后才能运行，属于本计划之外的软件验证项。",
    "STM32F103 的 USB 为全速 device，USB_DP 需 1.5k 上拉至 3V3（可内部使能）；原 CH32V203 的 USB 枚举方式不同，请复核 USB_DM/USB_DP 路径上的上下拉与串联电阻是否兼容。",
    "请复核 BOOT0 的上下拉（当前仅见 R1 10k 电阻在册），确保 STM32F103 上电时 BOOT0 被确定为低电平以从主 Flash 启动。",
    "STM32F103 与 CH32V203 在部分引脚的 5V 容忍度、ADC/PWM 复用功能上存在差异，请对照既有外围电路复核与本板 6 颗器件的连接是否仍满足电气约束。",
    "OSC_IN/OSC_OUT 上的外部晶振及负载电容值需按 STM32F103 的起振裕量重新核算，实际器件表未列出晶振位号，建议人工确认。",
    "NRST 复位网络上拉电阻与对地电容（若存在）需满足 STM32F103 复位时序要求，请人工复核。",
    "换型后需重新核对 3V3 电源去耦（100nF 等）在 LQFP-48 各 VDD/VSS 引脚上的就近布置，虽不改动走线，仍建议检查去耦是否充分。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 两者同为 LQFP-48 封装，引脚定义一致，且信号集合完全匹配（VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP），已在 verifiedSubstitutions 中确认可直接 pin-to-pin 替换；换型后仍满足现有网络集合与已布线的连接关系，无需改动板框、叠层、器件位置角度及任何走线。LCSC 料号由 C2977777 更新为 C8734。 |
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
