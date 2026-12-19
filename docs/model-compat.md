# 模型接入与多厂商兼容性实测记录

> #嘉立创EDA AI生态热身赛

> **2026-12-19 边界修复后复测（重要）**：本文件第 2/3 节的实测记录已于 **2026-12-19 在边界修复后最新 commit `189f1c4` 上重新实测**并更新：三家厂商均 `passed=true`、`simulated=false`、`changeCount=8`（授权改动 8 行，不覆写 `Name` 公式 `={Value}`），完整「器件—焊盘—网络」映射、`padRemapCheck`、原理图/PCB BOM 双端校验（PCB 端按实际存在字段校验）、字段级约束锁定全部通过；报告标注 `scope=metadata-only`、`libraryRebindRequired=true`（记录级元数据改版通过，非完整换型完成）；`docs/evidence/multi-model/*.json` 与 `*.md` 已替换为本次重跑的原始记录。此前 commit `2c9eaae`（第三轮审查修复）、`5f7d3a4`（硬化）、`8de0e43`（硬化前）与 `c15f495` 的旧记录均作为历史保留，不作为当前版本结果。

## 1. 接入方式

| 协议 | 配置 | 说明 |
| --- | --- | --- |
| OpenAI Chat Completions 兼容 | `ERESPIN_PROVIDER=openai`、`ERESPIN_BASE_URL`、`ERESPIN_API_KEY`、`ERESPIN_MODEL` | 覆盖多数国内外主流厂商，通常只需换 baseURL 与模型名 |
| Anthropic 原生 | `ERESPIN_PROVIDER=anthropic`、`ERESPIN_BASE_URL=https://api.anthropic.com` | 走 `/v1/messages` |
| 自定义 / 自研框架 | `ERESPIN_PROVIDER=custom` | 按 OpenAI 兼容协议对接 |
| 录制回放 | `ERESPIN_PROVIDER=replay` + `ERESPIN_REPLAY_FILE` | **仅用于离线单元自测与 CI**，报告强制标注 `simulated`，不计入实测厂商 |

凭据优先从环境变量读取，其次从仓库根目录 `.env` 读取（`src/llm/client.mjs` 内置零依赖加载器，显式环境变量优先级更高，不修改 `process.env`）。请勿把 Key 写进提示词、源码、README、日志或 git 提交；`.env` 已在 `.gitignore` 中。

## 1.1 立项承诺 · 计划接入的全球模型厂商（非实测结果）

> 本节对应报名立项表「计划接入的全球模型厂商」字段，是**计划清单而非实测成果**。赛事页面未设固定厂商选项，原文表述：「全球主流大模型均可接入」「鼓励适配全球主流模型厂商，挑战兼容十余家」「实测通过的厂商越多，获得的兼容性加分越多」。最终以提交作品时第 3 节的实测记录为准。

> 截至 2026-12-09，**仅 DeepSeek 一家确认可用凭据**，是本次必须完成实测的保底厂商；其余为计划扩展，取得凭据后再实测，未实测的一律不计入厂商数。

| 档位 | 厂商 | 模型族示例（以厂商当前公开版本为准） | 本项目接入方式 |
| --- | --- | --- | --- |
| **已确认可用 · 保底必测** | 深度求索 DeepSeek | `deepseek-flash`（DeepSeek-V4.1-Flash-1017）/ `deepseek-v4-pro` | `ERESPIN_PROVIDER=openai` + `https://api.deepseek.com` |
| 计划扩展 | 阿里云 · 通义千问 | Qwen Plus / Turbo | 同上 |
| 计划扩展 | 智谱 AI · GLM | GLM-4 Flash / Air | 同上 |
| 主力扩展 | 月之暗面 Kimi | Moonshot v1 系列 | 同上 |
| 主力扩展 | 字节跳动 · 豆包（火山方舟） | Doubao Seed 系列 | 同上 |
| 主力扩展 | 百度 · 文心（千帆） | ERNIE 系列 | 同上 |
| 主力扩展 | 腾讯 · 混元 | Hunyuan 系列 | 同上 |
| 主力扩展 | MiniMax | M 系列 | 同上 |
| 国际 | Anthropic | Claude Haiku / Sonnet 系列 | `ERESPIN_PROVIDER=anthropic`，原生 `/v1/messages` |
| 国际 | Google · Gemini | Gemini Flash 系列 | OpenAI 兼容端点 |
| 挑战 | Mistral AI | Mistral Small / Large 系列 | `openai` 兼容 |
| 挑战 | xAI · Grok | Grok mini 系列 | `openai` 兼容 |
| 挑战 | Cohere | Command 系列 | `openai` 兼容 |
| 挑战 | Meta · Llama（兼容端点） | Llama 3.x 系列 | `openai` 兼容 |

> **实测进展（2026-12-18 更新）**：上表为立项时的计划清单（档位保留原始填报口径）。其中深度求索 DeepSeek、月之暗面 Kimi、阿里云通义千问三家已完成真实 API 实测并通过（模型分别为 `deepseek-flash`、`kimi-k3`、`qwen3.8-max`，模型与证据见第 3 节）；其余仍为计划扩展，未实测不计入厂商数。

**DeepSeek 官方配置（2026-12-09 核实，来源 `api-docs.deepseek.com`）**

- OpenAI 兼容基址：`https://api.deepseek.com`（**不带 `/v1`**），端点为 `https://api.deepseek.com/chat/completions`。
- 当前模型名：`deepseek-flash`（由 DeepSeek-V4.1-Flash-1017 提供服务）、`deepseek-v4-pro`。
- ⚠️ `deepseek-chat` / `deepseek-reasoner` 已于 2026-07-24 弃用，`deepseek-v4-flash` 等旧名已退役；本项目 `.env.example` 已改用 `deepseek-flash`。
- 本项目以 `${baseURL}/chat/completions` 拼接，与官方地址形式一致；本地 mock 端点已验证该路径、Bearer 认证与响应解析（见第 5 节）。
- 实测配置：`cp .env.example .env` 后仅需填入 `ERESPIN_API_KEY`，其余环境变量已就位。

**计数与记录约束**（据赛事「怎么计数 / 提交什么」原文）：

- 所有厂商必须使用第 2 节**同一 commit、同一组测试样例**；只统计实测通过的厂商，同一家厂商只计一次。
- 用聚合平台（OpenRouter / 硅基流动等）切换不同底层模型**不能按多家厂商计数**；如使用，按平台记为一家并在表内说明。
- `replay` / `simulated` 记录不计入实测厂商（见第 5 节）。
- 每家通过验证的厂商均须注明**模型名称及版本**，并附测试样例、预期结果及运行命令；`out/compat-*.json` 的 `llm` 字段即运行证据。
- 各家 baseURL 与模型名以厂商官方文档为准，不写死在代码中；若某厂商仅提供私有协议，需先在 `src/llm/client.mjs` 增加 adapter 再实测。
- 排序依据：国内可直连、凭据易得、成本低者优先，确保至少一家真实跑通；后列厂商按凭据获取情况冲刺，未通过者如实记录为「未通过」，不修改测试样例迁就模型。

## 2. 标准测试样例（所有厂商必须用同一组）

- **作品版本**：`erespin-agent v0.1.0`，代码基准 **commit `189f1c4`**（2026-12-19 边界修复后）；所有厂商必须使用同一 commit、同一组样例，见第 3.1 节
- **测试样例**：`fixtures/baseline` + 改版诉求「把主控 U1 换成 STM32F103C8T6，保留全部已验证约束」
- **预期结果**：模型输出合法 ChangePlan（U1 / CH32V203C8T6 → STM32F103C8T6），裁决接受，写入 8 行授权改动（修复前版本为 9 行，因会覆写 `Name` 公式；修复后 `Name` 保持 `={Value}`），两份记录流通过 `lceda-pro format validate`，完整「器件—焊盘—网络」映射与几何零变化，`padRemapCheck` 通过（0 处需重映射），BOM 原理图/PCB 双端联动为 `C8734`，字段级约束锁定 0 违规，`passed=true`，另标注 `scope=metadata-only` / `libraryRebindRequired=true`（非完整换型完成）；ECO 报告另列出不阻断的残留旧器件库引用（按基线对比识别为 `partId` / `symbol` / `device` 共 3 项）
- **运行命令**：

```bash
export ERESPIN_PROVIDER=openai
export ERESPIN_BASE_URL=<厂商兼容端点>
export ERESPIN_API_KEY=<你的Key>
export ERESPIN_MODEL=<模型名称与版本>

node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6，保留全部已验证约束" \
  --out out/compat-<厂商> --report out/compat-<厂商>.json

node src/cli.mjs case 4        # 配置后会自动执行真实调用并写入 out/model-run.json
```

`out/*-report.json` 中的 `llm` 字段会记录 `provider / model / version / latencyMs / usage / simulated`，可直接作为运行记录附件。

## 3. 实测记录表（2026-12-19 在边界修复后 commit `189f1c4` 上重跑）

| 厂商 | 模型名称与版本 | 协议 / baseURL | 测试样例 | 预期结果 | 实际结果 | 通过 | 耗时 | 运行命令 | 日期 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 深度求索 DeepSeek | `deepseek-flash` / DeepSeek-V4.1-Flash-1017 | OpenAI 兼容 `https://api.deepseek.com` | 基线工程 + 换主控诉求（第 2 节） | 见第 2 节 | **通过**：`passed=true`、`changeCount=8`；两份记录流 `format validate` 均 `ok=true` / `errorCount=0`；约束锁定 8 行授权改动、0 违规；网表集合与几何零变化；BOM 双端校验通过（PCB 端按实际存在字段，联动 `C8734`）；五维复验全通过；残留引用 3 项如实暴露 | **是** | 5158 ms | 见第 2 节 | 2026-12-19（commit `189f1c4`） |
| 月之暗面 Kimi | `kimi-k3` | OpenAI 兼容 `https://api.moonshot.cn/v1` | 同上（同一组样例） | 见第 2 节 | **通过**：`passed=true`、`changeCount=8`；`format validate` 0 error；锁定字段级 0 违规、完整网表零变化、BOM 双端校验通过（PCB 端按实际存在字段，联动 `C8734`）；残留引用 3 项如实暴露 | **是** | 10174 ms | 同上，另设 `ERESPIN_TEMPERATURE=1`（该模型强制要求） | 2026-12-19（commit `189f1c4`） |
| 阿里云通义千问 | `qwen3.8-max` | OpenAI 兼容 `https://dashscope.aliyuncs.com/compatible-mode/v1` | 同上（同一组样例） | 见第 2 节 | **通过**：`passed=true`、`changeCount=8`；`format validate` 0 error；锁定字段级 0 违规、完整网表零变化、BOM 双端校验通过（PCB 端按实际存在字段，联动 `C8734`）；残留引用 3 项如实暴露 | **是** | 17453 ms | 同上 | 2026-12-19（commit `189f1c4`） |
|  |  |  |  |  |  |  |  |  |  |

> 三家通过厂商均为真实 API 调用，`llm.simulated=false`，`llm` 字段记录 provider / model / version / latencyMs / usage；全部基于**同一 commit `189f1c4`、同一组测试样例（第 2 节）**。运行证据归档于 `docs/evidence/multi-model/`：`compat-deepseek.json`、`compat-kimi.json`、`compat-qwen.json`（各含 `passed=true`、`changeCount=8`、verification 全通过、残留引用 3 项）与对应 `.md` ECO 报告，已全部替换为 2026-12-19 边界修复后重跑结果。`case 4` 真实调用另见 `out/model-run.json`。三家记录均标注 `scope=metadata-only`、`libraryRebindRequired=true`。
>
> 为兼容 Kimi 强制 `temperature=1`，接入层提供可选环境变量 `ERESPIN_TEMPERATURE`（默认仍为 0，DeepSeek 等既有厂商行为不变）。这是**模型请求参数适配**，不是测试样例或验收标准变更——三家的输入工程、改版诉求、预期结果、裁决严格性完全一致。提交 `8de0e43` 修正了 `llm.temperature` 记录字段，使其与实际请求参数一致（此前 Kimi 记录误显示为 0）；当前在 `189f1c4` 上重跑后每家 `compat-*.json` 的 `llm.temperature` 分别为 DeepSeek 0 / Kimi 1 / 通义千问 0。
>
> **当前实测通过厂商数 = 3**（DeepSeek、Kimi、通义千问），全部基于边界修复后最新 commit `189f1c4` 重跑；此前 `c15f495` 的旧记录（`changeCount=9`）与 `8de0e43` 的硬化前记录已由本次重跑取代，仅作历史对照。

### 3.1 达成通过前的真实迭代（测试样例与预期结果全程未改）

| 次序 | 真实结果 | 处置 |
| --- | --- | --- |
| 1 | `HTTP 402 insufficient_balance_error`（账户余额不足） | 参赛者充值；工具补上模型侧异常留证（零写入、退出码 1、错误写入 `llm.error`） |
| 2 | 模型把 `from` 填成 PCB 域内嵌器件对象 JSON，裁决层拒绝 | 工程摘要还原纯型号；Schema 层规范化型号引用；提示词明确 from/to 必须是纯型号 |
| 3 | 模型往可选字段 `recompute` 填自然语言说明，被当成结构化条目拒绝 | 统一字段语义：非结构化建议忽略并留 warning（内核本就不执行该字段）；提示词明确只允许空数组（2026-12-19 边界修复后：任意非空 `recompute`——含缺字段的不完整条目——均由裁决层明确拒绝，Schema 不再过滤成空数组后放行，`--plan-file` 同样回传 Schema 提示） |
| 4 | 模型输出不合法 JSON，解析失败 | JSON 提取改用括号配平；解析失败也纳入一次纠错重试 |
| 5 | **通过**（见上表） | 按第 2 节同一命令、同一测试样例重跑成功 |

> 以上只改「给模型看的摘要呈现」与「模型输出的规范化 / 容错」，**裁决严格性未降低**：仍要求目标型号在离线器件档案内、存在已验证替代关系、封装一致、与工程现状相符；幻觉型号与整板重生成仍一律拒绝。测试样例、预期结果与验收标准始终未变，也未用 `--plan-file` 或 `replay` 冒充真实调用。
>
> 2026-12-18 修复提交新增的约束：空 `replacements` 不再被当成 Schema 失败，而是统一由裁决层以「未提出可执行方案」明确拒绝；同一位号在 `replacements` 中重复出现会在 Schema 层直接拒绝；模型给出的 `pinRemap` 一律忽略并留 warning（焊盘重映射只信任离线器件档案的确定性裁决）。

> 赛事规则：使用**同一作品版本和同一组测试样例**验证不同厂商；只统计实测通过的厂商，同一家厂商只计一次。实测通过的厂商越多，兼容性加分越多。后续新增厂商必须基于**最新修复后的同一 commit**；若代码再次变更，所有厂商须按新版本重跑。

## 4. 未通过时如何记录

- 模型输出不符合 ChangePlan Schema：工具自动做一次纠错重试，错误写入 ECO 报告；仍失败则在 `stage: plan` 终止并给出原因。
- 模型输出不是合法 JSON 或对象被截断：括号配平提取，并同样给一次纠错重试；仍失败才终止。
- 模型侧异常（余额不足 / 鉴权失败 / 超时 / 网络错误）：`src/agent.mjs` 捕获后写入报告的 `llm.error`，**零写入、不崩溃、退出码 1**，便于作为失败证据留存。
- 可选字段（`recompute`）：内核尚未实现公式重算，只允许空数组 `[]`；任意非空请求——无论条目是否完整——均交裁决层明确拒绝（不再接受后不执行），Schema 仅对缺字段条目的原始数组给出 `schemaWarnings` 提示且不截断过滤，`--plan-file` 路径同样在结果 `warnings` 中回传，不产生任何写入。
- 以上失败均如实记为「未通过」，不要修改测试样例去迁就某个模型，也不要用 `--plan-file` 或 `replay` 回放结果冒充厂商实测；离线回放一律标注 `simulated` 且不计入厂商数。

## 5. 当前状态

- 代码层：多厂商接入、Schema 校验、输出规范化、JSON 解析纠错、模型侧异常留证均已实现；录制回放路径（`case 4`）与本地 mock 协议自检均通过。2026-12-19 边界修复后，在最新 commit `189f1c4` 上以真实模式重跑 `npm test`，4 个案例全部通过（`lceda-pro format validate` 真实调用、真实模型调用通过，并新增边界回归断言）。
- **真实厂商实测：已通过 3 家**——DeepSeek `deepseek-flash`、月之暗面 Kimi `kimi-k3`、阿里云通义千问 `qwen3.8-max`，均使用参赛者凭据、`simulated=false`，在**同一 commit `189f1c4`、同一组测试样例**上跑通完整闭环（2026-12-19 边界修复后重跑，`changeCount=8`、五维复验全通过），详见第 3 节与 `docs/evidence/multi-model/`。**「至少一家厂商实测通过」的硬性门槛已达成**，实测通过厂商数为 3。其余计划厂商取得可用网络与凭据后可继续按同一版本扩充。
- 报名立项表已按第 1.1 节填报「计划接入的全球模型厂商」计划清单；该清单仅为计划，提交作品时以本文件第 3 节的实测通过数为准，未通过或未取得凭据的厂商不计入。
- 协议链路自检（2026-12-09，本地 mock 端点，**不是真实厂商实测、不计入厂商数**）：`ERESPIN_BASE_URL` 不带 `/v1` 时正确请求 `/chat/completions`，Bearer 认证头正确，带 ` ```json ` 围栏的响应能被 `extractJson` 解析且 ChangePlan 校验通过，`llm.simulated=false`。此项仅排除协议层问题，不能替代 DeepSeek 真实 API 实测。
- 凭据安全：参赛者曾把 Key 误填进 `.env.example`（该文件未被忽略）。已搬入 `.env` 并清空模板，复核暂存文件与该文件历史（`model-compat.md` 自述）均不含密钥；建议该 Key 若曾外发过则在 DeepSeek 后台轮换。