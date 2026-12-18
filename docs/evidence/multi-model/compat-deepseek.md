# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T14:49:36.409Z → 2026-12-18T14:49:42.973Z（6564 ms）
- 模型：openai / deepseek-flash
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 精准换型为档案内 pin-to-pin 的 STM32F103C8T6，其余器件、走线与约束全部保持不变。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "档案登记 verifiedSubstitutions 明确 CH32V203C8T6 -> STM32F103C8T6 为同封装 LQFP-48、同引脚分布的直接换型；两者的 VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP 信号集合一致，现有网络名集合（3V3、GND、NRST、BOOT0、OSC_IN、OSC_OUT、SWCLK、SWDIO、USART1_RX/TX、USB_DM/DP）无需增删，可保留既有器件位置、角度与全部已布好的线。"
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
    "工程摘要中 U1 同时存在 pcb 域与 sch 域两条记录，本次仅出一条替换条目；需要内核按确定性档案同步更新原理图位号 U1 的器件与符号，确保两域一致。",
    "换型后供应商料号由 C2977777 变为 C8734，BOM/采购信息、贴片料站需同步复核。",
    "CH32V203 与 STM32F103 在启动、时钟树、Flash/SRAM 容量与调试协议实现上存在差异，既有固件不可直接沿用，需按 STM32F103C8T6 重新编译与下载验证。",
    "需复核 LQFP-48 封装焊盘与引脚映射由确定性档案裁决后的通断一致性，特别是多组 VDD/VSS 电源脚与 VDDA/VSSA 的供电与去耦；当前工程仅见 C1（100nF）与 R1（10k），建议人工确认去耦与 BOOT0 下拉数量是否足够，本次不改动任何器件。",
    "USB_DM/USB_DP 与 USART1 复用脚在 STM32F103C8T6 上依赖固件重映射配置，需人工复核网络名与新芯片引脚功能对应关系。",
    "本次未改动 U2（ME6211C33M5G）及其 EN/NC 网络，3.3V 供电能力对 STM32F103C8T6 需人工确认余量。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 档案登记 verifiedSubstitutions 明确 CH32V203C8T6 -> STM32F103C8T6 为同封装 LQFP-48、同引脚分布的直接换型；两者的 VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1_TX/USART1_RX/SWDIO/SWCLK/USB_DM/USB_DP 信号集合一致，现有网络名集合（3V3、GND、NRST、BOOT0、OSC_IN、OSC_OUT、SWCLK、SWDIO、USART1_RX/TX、USB_DM/DP）无需增删，可保留既有器件位置、角度与全部已布好的线。 |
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
