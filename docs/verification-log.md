# 本机真实验证记录

> #嘉立创EDA AI生态热身赛

> **2026-12-19 边界修复（commit `189f1c4`，优先阅读）**：针对第三轮与补充代码审查发现的问题，本次新增/修正：
>
> - `src/cli.mjs`：`--report` 指向输入工程目录内时直接拒绝（不覆盖原工程），与 `--out` 输出工程内任意文件（`.eprj3` 索引、记录流等，含派生 `.md`）冲突时同样拒绝（零输出、输入不变）；无 `.json` 后缀分别输出 `X`（JSON）与 `X.md`（Markdown），不再自覆盖；`validate` 校验失败或 EDA CLI 缺失时返回非零退出码；输出 JSON 增加 `scope` / `libraryRebindRequired`；
> - `src/core/records.mjs` / `src/core/locks.mjs`：新增 `listProjectFiles` 枚举工程全部文件用于报告冲突检查；解析保留原始行布局（空行与混合行尾逐字节写回），约束锁定增加 `FILE_LAYOUT_CHANGED` 检查覆盖非记录行；
> - `src/core/graph.mjs` / `src/core/pinmap.mjs`：器件键纳入器件 ID，同文件重复位号不再静默覆盖，裁决因匹配到多个器件而拒绝；任意非空 `recompute` 请求（含不完整条目）由裁决层明确拒绝（内核尚未实现公式重算，不再接受后不执行）；
> - `src/eda/verify.mjs` / `src/core/report.mjs`：报告标注 `scope=metadata-only`、`libraryRebindRequired=true`，ECO 结论改为「记录级元数据改版复验通过（非完整换型完成）」；BOM 返回 `fieldsChecked` / `manufacturerPartPresent`，PCB 端按实际存在字段校验；
> - `tools/demo-server.mjs`：`/docs/auto-demo.html`（及 `/auto-demo.html`）路由指向自动演示页，修复 README 地址 404；
> - `src/llm/prompt.mjs` / `src/llm/schema.mjs` / `src/agent.mjs`：提示词同步为「recompute 仅允许空数组」；Schema 不再过滤不完整条目（保留原始数组交裁决层拒绝），缺字段条目仅记 `schemaWarnings`；Schema 提示对所有入口（含 `--plan-file`）经 `result.warnings` 返回；
> - `tests/case-01/02`：新增空行保持、同文件重复位号拒绝、非空/不完整 recompute 拒绝与 plan-file Schema 提示、`--report` 输入工程防护与输出工程文件冲突拒绝、`--report` 无后缀双文件、`validate` 非零退出码、报告范围口径与 BOM 字段范围等回归断言。
>
> **本机实际执行（2026-12-19，Node v22.23.4，嘉立创EDA专业版 `4.1.126.e878aa07`，配置 DeepSeek API Key，commit `189f1c4` 真实模式）**：`npm test` **4 个案例全部 PASS**；官方 `format validate` 真实调用通过（改写前后均 0 error）；案例 1 全部新增边界回归通过；案例 2 显示「授权改动 8 行；违规 0 条」「残留旧器件库引用 3 项（partId / Symbol / Device）」及「口径收紧：scope=metadata-only、libraryRebindRequired=true；BOM 仅校验各端实际存在的字段」；案例 4 真实模型调用完成（openai/deepseek-flash，结果 通过）。三家厂商（DeepSeek / Kimi / 通义千问）也在同一 commit `189f1c4` 上重跑通过（`changeCount=8`、`simulated=false`，耗时 5158 / 10174 / 17453 ms，`scope=metadata-only`、`libraryRebindRequired=true`、残留引用 3 项如实暴露），`docs/evidence/` 已替换为本次证据。下方 2026-12-18 硬化记录与 2026-12-09 记录仅作历史对照。

> **2026-12-18 硬化修订（commit `5f7d3a4`，历史记录；其证据已由 2026-12-19 边界修复后 `189f1c4` 重跑取代）**：针对代码审查发现的复验语义问题，本次新增/修正：
>
> - `src/eda/verify.mjs`：新增 `padRemapCheck`（裁决要求的每处 PAD_NET 重映射必须恰好落实一次，漏改/多改即失败回滚）；网表保留升级为完整「器件—焊盘—网络」映射比对，不再只比较网络名集合；BOM 校验覆盖原理图与 PCB 双端（原理图型号/厂商料号/立创编号/值；PCB 端必检型号/立创编号/值，存在厂商料号时一并校验；PCB 位号缺失或重复即失败）；残留引用检查改为与基线比较，能识别 UUID 形式的 `Symbol` / `Device` / `partId` 残留（案例 2 实测 3 项，仍不阻断）；
> - `src/core/locks.mjs`：约束锁定增加字段级校验，授权行实际写入内容必须与 ECO 登记的 `after` 完全一致；`src/core/eco.mjs`：PCB 侧补齐 DeviceName 普通字符串联动与位号唯一性保护，重映射变更记录携带 designator/signal/fromPad/toPad 元数据；
> - `src/core/transaction.mjs`：输出目录与输入工程相同或互相包含时直接拒绝，原工程零改动；`src/agent.mjs`：`--dry-run` 复验通过返回 `passed=true`，回滚原因进入 `reasons`；`src/cli.mjs`：修正默认输出路径并输出 `padRemapCheck`；
> - `tools/demo-server.mjs` 与 `docs/auto-demo.html`：演示口径更新为 8 行授权改动、GD32 Pin-to-Pin 0 处重映射（重映射由合成档案 `DEMO_REMAP_MCU` 验证），并增加 Host/Origin 校验与随机访问令牌（无令牌 / 跨源 / 伪造 Host 均返回 403）；
> - `tests/case-01/02/04`：新增完整焊盘-网络错接拦截、UUID 残留识别、`--dry-run` 一致性、输出目录防护、PCB 位号缺失回滚、PAD_NET 漏改回滚等回归断言；真实模型调用失败或异常现在会留证并使案例 4 失败。
>
> **本机实际执行（2026-12-18，commit `5f7d3a4` 硬化后，历史记录）**：`npm test` **4 个案例全部 PASS**（真实 `format validate`；案例 4 真实模型调用通过）；三家厂商同一 commit 重跑通过（`changeCount=8`、`simulated=false`）；该版本证据已由 2026-12-19 `189f1c4` 重跑结果取代。

> **2026-12-18 修复说明与真实模式重跑结果（历史记录）**：2026-12-18 的修复提交完成了以下改动，并已在**修复后 commit `8de0e43`** 上以**真实模式**（本机有 `lceda-pro`，官方 `format validate` 真实调用）重跑通过；该版本证据已被硬化后 `189f1c4` 重跑结果取代：
>
> - `src/core/eco.mjs`：不再把 BOM 属性 `Name` 覆写成硬编码型号（`={Value}` 公式保留）；`SymbolName` 仅在原本等于旧型号时才同步改名；换型授权改动由 9 行变为 8 行；
> - `src/core/eco.mjs`：`PAD_NET` 焊盘重映射同时校验 `componentId`，不再误改其他器件的同编号焊盘；
> - `src/core/records.mjs`：未改动行保留原始行尾（CRLF 不再被整份改写）与末行换行状态；
> - `src/llm/schema.mjs` / `src/core/pinmap.mjs`：空 `replacements` 视为模型放弃并交由裁决层明确拒绝（不再判 Schema 失败）；同一位号重复出现直接拒绝；模型给出的 `pinRemap` 忽略并留 warning；
> - `src/core/locks.mjs`：补充基线文件缺失检查；`src/core/transaction.mjs`：克隆/提交异常路径清理临时目录并恢复旧输出目录；
> - `src/core/report.mjs`：离线 SKIPPED 不再误显示为「存在失败」，新增残留旧器件引用检查展示；`src/eda/cli.mjs`：JSON 信封匹配更稳健；
> - `src/agent.mjs`：纠错重试保留首次调用的耗时/usage（写入 `repair` 字段），不再覆盖丢失；
> - `src/llm/client.mjs`：`llm.temperature` 记录字段改用解析后的实际请求值（设置 `ERESPIN_TEMPERATURE=1` 时不再误记为回退值 0；请求参数原本已正确）；`tests/case-04` 增加默认 0 / 覆盖 1 的回归断言；
> - `src/eda/verify.mjs`：新增不阻断的 `residualReferenceCheck`，如实暴露 `partId` / `Symbol` / `Device` 等器件库引用未随换型更新；
> - `profiles/devices.json`：更正 GD32F103C8T6 引脚（USART1 在 30/31 脚，与 STM32F103C8T6 的 LQFP-48 引脚定义一致）与 XC6206P332MR 封装（SOT-23-3L 三引脚），移除不成立的 ME6211→XC6206 替代关系；焊盘重映射机制改由**测试专用合成档案** `fixtures/scenarios/profiles-remap-test.json`（虚构器件 `DEMO_REMAP_MCU`）验证，不再冒充真实器件数据；
> - 测试：案例 1/2/4 增加回归断言（CRLF 字节保持、空提议拒绝、重复位号拦截、PAD_NET 按器件限定作用域、`Name` 公式保留、残留引用提示、GD32 Pin-to-Pin 0 处重映射、合成档案 2 处重映射）。
>
> **2026-12-18 真实模式重跑（commit `8de0e43`，硬化前历史记录）**：`npm test` 4 个案例全部 PASS（真实 `lceda-pro format validate`）；案例 2「授权改动 8 行；违规 0 条」「`Name` 公式 `={Value}` 未被覆写」「残留旧器件库引用 1 项（`partId`）如实暴露」；案例 4「temperature 记录：默认 0；`ERESPIN_TEMPERATURE=1` 时记录 1」「GD32F103C8T6 换型：0 处焊盘重映射」「合成档案换型：2 处 PAD_NET 重映射（30→42、31→43）」「真实模型调用完成：openai/deepseek-flash，结果 通过」。三家厂商也在同一 commit `8de0e43` 上重跑通过。该版本证据已被 `189f1c4` 重跑结果取代，保留作历史对照。

本文件记录开发机上**实际执行**的验证结果，供评委核对。可用 `npm test` 在本机重跑。

## 环境

| 项 | 实际值 | 获取方式 |
| --- | --- | --- |
| 操作系统 | Windows（Git Bash） | — |
| Node.js | v22.23.4 | `node -v` |
| Git | 2.55.0.windows.3 | `git --version` |
| 嘉立创EDA专业版 | `4.1.126.e878aa07` | `lceda-pro --help` 首行 |
| CLI 端点 | 2026-12-09：`connected:true`、`versionMatch:true`、`resultChannel:true`；2026-12-18 重跑：编辑器桥接 `connected:false`（`format validate` 不依赖编辑器，仍可独立调用，见 `src/eda/cli.mjs`） | `lceda-pro doctor` |
| CLI 可执行文件 | `D:/lceda-pro/lceda-pro.exe`（国内版 `lceda-pro`） | `command -v lceda-pro` |
| 执行日期 | 2026-12-09（首次，修复前版本）；2026-12-18（`8de0e43` 修复后、`5f7d3a4` 硬化后重跑）；**2026-12-19（最新 commit `189f1c4` 边界修复后真实模式重跑）** | — |

## 官方格式校验（非预设结果）

| 文件 | 命令 | 结果 |
| --- | --- | --- |
| `fixtures/baseline/sch/Main/P1.esch2` | `lceda-pro format validate --file <abs>` | `value.ok=true`，error 0 / warning 0 / info 12 |
| `fixtures/baseline/pcb/Board1.epcb2` | `lceda-pro format validate --file <abs>` | `value.ok=true`，error 0 / warning 0 / info 19 |
| 改版后的两份记录流 | 由 `verifyProject()` 逐文件自动调用 | `value.ok=true`，error 0 |

info 均为 `REF_UNVERIFIABLE`：单文档导出不含 SYMBOL / FOOTPRINT / DEVICE 库文档，官方校验器无法交叉验证库引用，属信息级提示，不影响 `value.ok`。**这也意味着 `format validate` 不能证明器件库引用语义正确**；硬化后的 `residualReferenceCheck` 会按基线对比，在 ECO 报告中如实列出残留的旧器件库引用（`partId` / `symbol` / `device` 共 3 项，含 UUID 形式，不阻断）。

## `npm test` 完整输出（真实模式，2026-12-19，最新 commit `189f1c4`）

```
> erespin-agent@0.1.0 test
> node tests/run-all.mjs

ReSpin Agent 测试案例 · #嘉立创EDA AI生态热身赛

PASS  案例 1 · 工程解析 + 官方格式校验 + 越权指令拦截
      - 解析 97 条记录、6 个器件、15 个网络
      - 官方校验通过：pcb/Board1.epcb2（0 error / 19 info）
      - 官方校验通过：sch/Main/P1.esch2（0 error / 12 info）
      - Schema 层拦截「整板重新生成」指令
      - 回归：CRLF / 无末行换行的记录流保持原始字节
      - 回归：空行与混合行尾在未改动时逐字节保留
      - 回归：空提议走裁决拒绝而非 Schema 失败；重复位号在 Schema 层拦截
      - 回归：同文件重复位号不再静默覆盖（U2→U1 后识别 2 条 U1，裁决拒绝）
      - 回归：非空 recompute（含不完整条目）均由裁决层明确拒绝，plan-file 同样回传 Schema 提示，不再过滤成空数组假通过
      - 回归：PAD_NET 重映射按器件限定作用域；Name 公式保留
      - 回归：网表保留按器件-焊盘-网络完整映射校验（网络名集合不变也能拦截错接）
      - 回归：残留检查识别 UUID 旧引用（3 项：partId / symbol / device）
      - 回归：--dry-run 复验通过返回 passed=true、报告一致且零落盘
      - 回归：输出目录等于/包含于输入工程时拒绝写入，原工程字节不变
      - 回归：PCB 缺少目标位号时 BOM 双端校验失败并事务回滚，不静默通过
      - 回归：PAD_NET 重映射漏改时 padRemapCheck 失败并事务回滚
      - 回归：--report 指向输入工程目录内时拒绝执行，原工程字节不变
      - 回归：--report 与输出工程文件（索引/记录流）冲突时拒绝，不覆盖输出工程且输入不变
      - 回归：--report 无 .json 后缀时分别生成 X 与 X.md，不再自覆盖
      - 回归：validate 校验失败或 CLI 缺失时返回非零退出码
      - EDA CLI 4.1.126.e878aa07；编辑器端点 已连接

PASS  案例 2 · Pin-to-Pin 换主控的精准增量改版
      - 完整流程通过：模型提议 → 裁决 → 写入 → 复验
      - 官方校验 2 份文件；授权改动 8 行；违规 0 条
      - 器件位置 / 板框 / 布线几何零改动
      - 原理图器件型号 + 立创编号 + PCB 属性三端联动（测试同时断言原理图与 PCB 两端）
      - 回归：Name 公式 ={Value} 未被覆写
      - 已知限制已暴露：残留旧器件库引用 3 项（partId / Symbol / Device），不阻断但需在编辑器中重绑目标器件库
      - 口径收紧：scope=metadata-only、libraryRebindRequired=true；BOM 仅校验各端实际存在的字段
      - 原工程字节级不变，输出为独立完整工程
      - ECO 报告已输出：out/case02-report.json / out/case02-ECO.md

PASS  案例 3 · 幻觉拦截与事务回滚
      - 模型幻觉（虚构器件）在裁决层被拦截，零写入
      - 复验不通过 → 事务回滚，完整保留失败证据
      - 原工程字节级不变（对比全部文件 SHA-256）

PASS  案例 4 · 引脚重映射与多厂商模型接入
      - 模型接入层跑通（录制回放，报告明确标注 simulated，仅用于离线自测）
      - temperature 记录：默认 0；ERESPIN_TEMPERATURE=1 时记录 1，与实际请求参数一致
      - GD32F103C8T6 换型：引脚定义一致，0 处焊盘重映射，网表不变且格式校验通过
      - 合成档案换型：2 处 PAD_NET 重映射（30→42、31→43），按器件限定作用域，网络名集合不变
      - 真实模型调用完成：openai/deepseek-flash，结果通过

全部通过：4 个案例
```

完整输出可在本机执行 `npm test` 复现（`out/` 已 gitignore，运行产物不提交）。

### 2026-12-09 修复前版本输出（历史对照，已由 2026-12-18 重跑取代）

修复前版本的 `npm test` 同样 4 个案例 PASS，但当时为 9 行授权改动、无残留引用提示，案例 4 为「非 Pin-to-Pin 换型：2 处焊盘重映射」。该版本输出与当时生成的 `out/` 文件已被本次重跑结果取代，记录见本文件 git 历史（提交 `ba36a41` 之前版本）。

## 离线 CI 模式

命令：`LCEDA_CLI=__nonexistent_eda_cli__ ERESPIN_OFFLINE=1 npm test`

结果：4 个案例全部 PASS；两份记录流的官方校验显式输出 `SKIPPED（当前环境无 lceda-pro CLI，CI 离线模式）`，`verification.mode = "offline"`。**离线模式不冒充真实校验结果**，仅用于无 EDA 客户端环境的逻辑回归。

2026-12-18 硬化后的离线回归输出（`LCEDA_CLI=__no_eda_client_in_ci__ ERESPIN_OFFLINE=1 npm test`）：4 个案例全部 PASS；案例 2 输出「官方校验 2 份文件；授权改动 8 行；违规 0 条」「回归：Name 公式 ={Value} 未被覆写」「已知限制已暴露：残留旧器件库引用 3 项（partId / Symbol / Device）」；案例 4 输出「GD32F103C8T6 换型：引脚定义一致，0 处焊盘重映射」与「合成档案换型：2 处 PAD_NET 重映射（30→42、31→43），按器件限定作用域」。硬化后真实模式（有 `lceda-pro`、配置 API Key）与真实模型调用已于 2026-12-18 在本机完成，见上文完整输出与下一节。

## 真实大模型 API 调用（2026-12-19，最新 commit `189f1c4`，最终结果）

| 项 | 实际值 |
| --- | --- |
| 厂商 / 模型 | 深度求索 DeepSeek / `deepseek-flash`（DeepSeek-V4.1-Flash-1017） |
| 协议与端点 | OpenAI Chat Completions 兼容，`https://api.deepseek.com/chat/completions` |
| 凭据来源 | 参赛者本人填入本地 `.env`（已在 `.gitignore` 中，未提交） |
| 测试样例 | `fixtures/baseline` + 「把主控 U1 换成 STM32F103C8T6，保留全部已验证约束」 |
| 命令 | `node src/cli.mjs apply fixtures/baseline "<诉求>" --out out/compat-deepseek --report out/compat-deepseek.json`，另执行 `npm test`（`case 4` 真实调用写入 `out/model-run.json`） |
| 结果 | **通过**：`passed=true`、`stage=apply`、`changeCount=8`、退出码 0 |
| 闭环复验 | 五维复验全通过：两份记录流 `format validate` 均 `ok=true` / `errorCount=0`；约束锁定 8 行授权改动、0 违规（字段级一致）；完整「器件—焊盘—网络」映射零增删改、`padRemapCheck` 通过；BOM 双端校验通过（PCB 端按实际存在字段，联动 `C8734`）；报告标注 `scope=metadata-only` / `libraryRebindRequired=true`；`residualReferenceCheck` 如实暴露 3 项旧器件库引用（`U1 partId CH32V203C8T6.1`、`symbol 0000000000000014`、`device 000000000000001e`，不阻断）；输出独立完整工程 `out/compat-deepseek/` |
| `simulated` | `false`（真实 API 调用，非回放） |
| 模型记录 | `llm.latencyMs=5158`、`llm.temperature=0`；usage：prompt 2072 / completion 861 / total 2933 tokens（`case 4` 的 `out/model-run.json`：`latencyMs=6900`（`llm.latencyMs=4559`），prompt 2072 / completion 981 / total 3053，`simulated=false`） |
| 运行证据 | `out/compat-deepseek.json`、`out/compat-deepseek.md`、`out/compat-deepseek/`、`out/model-run.json`（`case 4`：`passed=true`、`changeCount=8`、`verificationPassed=true`）；已归档 `docs/evidence/` 与 `docs/evidence/multi-model/` |

同一 commit `189f1c4` 上另跑通两家（详见 `docs/model-compat.md` 第 3 节）：Kimi `kimi-k3`（`ERESPIN_TEMPERATURE=1`、`llm.temperature=1`，10174 ms）、通义千问 `qwen3.8-max`（`llm.temperature=0`，17453 ms），均 `passed=true`、`changeCount=8`、`simulated=false`、五维复验全通过、残留引用 3 项如实暴露。

`npm test` 最终为 **4 个案例全部 PASS**，案例 4 输出「真实模型调用完成：openai/deepseek-flash，结果 通过」。

### 2026-12-09 修复前版本记录（历史对照）

修复前首次真实验证：DeepSeek `deepseek-flash` 调用通过，当时 `changeCount=9`、`llm.latencyMs=4256`、usage prompt 2047 / completion 746 / total 2793；`npm test` 4 个案例 PASS。该记录已被 2026-12-18 重跑结果取代，保留在 git 历史与本文件修订记录中。

### 达成通过前的迭代（如实记录，测试样例与预期结果全程未改）

| 次序 | 结果 | 处置 |
| --- | --- | --- |
| 1 | `HTTP 402 insufficient_balance_error`（账户余额不足，642 ms） | 参赛者充值；补上模型侧异常留证（零写入、退出码 1、`llm.error`） |
| 2 | 模型把 `from` 填成 PCB 域内嵌器件对象 JSON，裁决拒绝 | 摘要还原纯型号 + Schema 规范化型号引用 + 提示词约束 |
| 3 | 模型往可选 `recompute` 填中文说明，裁决拒绝 | 非结构化建议忽略并留 warning（内核本就不执行该字段） |
| 4 | 模型输出不合法 JSON，解析失败 | 括号配平提取 + 解析失败也纳入一次纠错重试 |
| 5 | **通过**（见上表） | 同一命令、同一测试样例重跑成功 |

上述改动只涉及「给模型看的摘要呈现」与「模型输出的规范化 / 容错」，**裁决严格性未降低**（档案内型号、已验证替代关系、封装一致、与工程现状相符仍为硬约束），未用 `--plan-file` 或 `replay` 冒充真实调用。详细记录见 `docs/model-compat.md` 第 3.1 节。

## 未执行的部分（如实标注）

- ERC / DRC / Gerber 导出：需要 GUI 会话，本项目默认不依赖，以保证 CI 与评委环境可复现。
- 其余计划厂商实测：截至 2026-12-19 实测通过 3 家（DeepSeek、Kimi、通义千问，见 `docs/model-compat.md` 第 3 节，均基于最新 commit `189f1c4` 重跑）。
- 修复后真实模式验证与真实大模型调用：已于 2026-12-19 在本机完成并更新本记录；离线 CI 模式仍保留以支持无 EDA 客户端环境。
- 演示视频：2026-12-11 旧版 `BV1g1CxzSER7` 录制于修复前版本（9 行与 GD32 重映射旧口径），已由 2026-12-19 重录发布的 [BV1bDUVzxEFX](https://www.bilibili.com/video/BV1bDUVzxEFX/)（2:56）替代；旧版版本差异在本文件上方如实标注。
- 报名立项、GitHub 公开仓库与连续 commit：赛事规则要求参赛者本人完成。