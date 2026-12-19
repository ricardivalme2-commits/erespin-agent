# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-19T08:01:51.000Z → 2026-12-19T08:02:03.535Z（12535 ms）
- 模型：openai / kimi-k3
- 结论：**记录级元数据改版复验通过（非完整换型完成）**
- 改版范围：记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 U1 由 CH32V203C8T6 原位换型为档案内已验证的引脚兼容型号 STM32F103C8T6，保留全部已验证约束",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "二者同属 LQFP-48 封装且引脚分布完全一致（已验证 pin-to-pin 替代），VDD/VSS、NRST、BOOT0、OSC_IN/OSC_OUT、USART1_TX/RX、SWDIO/SWCLK、USB_DM/DP 信号集合一一对应，无需改动任何走线、位号、位置与网络名即可直接替换"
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
    "内核架构由 RISC-V 变为 Cortex-M3，原固件不可直接烧录，需用 STM32F103 工程重新编译并确认时钟树与启动文件",
    "采购料号由 C2977777 变更为 C8734，需人工更新 BOM 与贴片资料",
    "BOOT0 电平与启动模式约定需在 STM32F103 上复核确认",
    "去耦电容（C1）与复位电路参数虽沿用原设计，建议人工复核是否满足 STM32F103C8T6 数据手册要求",
    "替换后建议重新执行 DRC 与连通性检查，确认全部 17 个焊盘网络与原有走线完好"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 二者同属 LQFP-48 封装且引脚分布完全一致（已验证 pin-to-pin 替代），VDD/VSS、NRST、BOOT0、OSC_IN/OSC_OUT、USART1_TX/RX、SWDIO/SWCLK、USB_DM/DP 信号集合一一对应，无需改动任何走线、位号、位置与网络名即可直接替换 |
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
