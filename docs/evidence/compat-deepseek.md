# ReSpin 工程变更报告（ECO）

> #嘉立创EDA AI生态热身赛

- 改版诉求：把主控 U1 换成 STM32F103C8T6，保留全部已验证约束
- 执行时间：2026-12-18T14:33:16.446Z → 2026-12-18T14:33:22.498Z（6052 ms）
- 模型：openai / deepseek-flash
- 结论：**通过**

## 1. 模型提议与内核裁决

```json
{
  "intent": "将主控 MCU U1 由 CH32V203C8T6 更换为管脚兼容的 STM32F103C8T6，其余器件、网络与走线保持原样。",
  "replacements": [
    {
      "designator": "U1",
      "from": "CH32V203C8T6",
      "to": "STM32F103C8T6",
      "reason": "两者均为 LQFP-48 且已登记为管脚兼容替换，VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1/USB/SWD 等信号集合一致，可直接换型以保持现存网络与走线不变。"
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
    "PCB 侧 U1 的 footprint 字段为空，需人工确认 PCB 封装确为 LQFP-48_7x7mm_P0.5mm 与 STM32F103C8T6 一致后再落料。",
    "换型后供应链编码由 C2977777 变更为 C8734，需同步更新 BOM/采购与贴片清单。",
    "CH32V203C8T6 与 STM32F103C8T6 内核与时钟树不同（主频、PLL、Flash 等待周期、启动配置），固件需重新编译并验证 OSC_IN/OSC_OUT 外部晶振频率与 BOOT0 上下拉配置。",
    "需复核 USB_DP 是否需要外部 1.5kΩ 上拉以及 SWDIO/SWCLK、NRST 上拉与去耦电容布局是否满足 STM32F103 的推荐值。",
    "确认 U2（ME6211C33M5G）输出电流裕量满足 STM32F103C8T6 工作电流，并核对外部 3V3 电源纹波与模拟电源滤波需求。",
    "原理图符号库中 U1 的引脚映射（特别是 USB_DP/USB_DM、USART1 默认引脚）需由确定性档案重新裁决焊盘，模型不提供 pinRemap。",
    "本次仅换料，不重新布局布线；换型后建议全板 DRC 与网表一致性复核，确认无新增未连接网络。"
  ]
}
```

- 裁决结果：接受
- 引脚信号核验：
  - U1: CH32V203C8T6 → STM32F103C8T6，核验 12 个信号

## 2. 记录级变更清单

| 文件 | 行 | 类型 | 变更 | 原因 |
| --- | --- | --- | --- | --- |
| `sch/Main/P1.esch2` | 4 | schematic-component | `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` → `{"partId":"CH32V203C8T6.1","x":400,"y":600,"rotation":0,"isMirror":...` | 两者均为 LQFP-48 且已登记为管脚兼容替换，VDD/VSS/NRST/BOOT0/OSC_IN/OSC_OUT/USART1/USB/SWD 等信号集合一致，可直接换型以保持现存网络与走线不变。 |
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
