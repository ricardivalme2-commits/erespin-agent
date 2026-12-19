# ReSpin Agent — 嘉立创EDA `.eprj3` 精准增量改版 Agent

> #嘉立创EDA AI生态热身赛

[![CI](https://github.com/ricardivalme2-commits/erespin-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ricardivalme2-commits/erespin-agent/actions/workflows/ci.yml)

**参赛赛道：AI Agent 赛道** ｜ 作品形式：独立 Agent（可插拔多厂商大模型 + 确定性工程内核）

一句话定位：**让大模型只负责「提议」，把「写板」的权力交给可验证的确定性内核。**

### 30 秒看懂（不想读全文，看这里就够了）

![改版前后对比：U1 换型，授权改动逐行登记，五维复验全通过](docs/assets/before-after.svg)

**它解决什么**：硬件改版时（换主控、断供替代、降本换型），已经验证过的板框、叠层、网络、布线、BOM 都不能丢。ReSpin 只改该改的几行，其他一个字节不动，并逐文件调用嘉立创官方格式校验器（只校验单文档格式；器件库引用一致性仍需人工复核，见第 10 节）。

**谁适合用**：需要小范围精准换料、又不想让 AI 重画整板的硬件工程师。

- 🖼️ **一眼看懂**：[静态速览页](docs/quick-view.html)（双击即可打开，离线可读，含逐行改动与复验结果）
- 🎬 **看真实运行**：[B 站 3 分钟演示](https://www.bilibili.com/video/BV1bDUVzxEFX/)（2026-12-19 重录版，2:56）
- ▶️ **本地自动演示**：`node tools/demo-server.mjs` 后打开 `http://127.0.0.1:8787/docs/auto-demo.html`（逐条真实执行命令，约 3:50）
- 🧪 **动手复现**：本文第 4 节，`npm test` 零配置跑通 4 个案例

> **2026-12-19 边界修复（请先读，最新 commit `189f1c4`）**：针对第三轮与补充代码审查修复——① `--report` 指向输入工程目录内或与 `--out` 输出工程内任意文件（`.eprj3` 索引、记录流等，含派生 `.md`）冲突时直接拒绝，不会覆盖原工程或输出工程文件；无 `.json` 后缀时分别输出 `X`（JSON）与 `X.md`（Markdown），不再自覆盖；② 空行与原始行布局逐字节保留，约束锁定同时校验非记录行；③ 器件键纳入器件 ID，同一文件重复位号不再静默覆盖，裁决因匹配到多个器件而拒绝；④ 任意非空 `recompute` 请求（含缺少 `formula` 等字段的不完整条目）均由裁决层明确拒绝（内核尚未实现公式重算，不再“接受后不执行却通过”；Schema 不再把不完整条目过滤成空数组后放行，`--plan-file` 路径同样回传 Schema 提示）；⑤ `validate` 校验失败或 EDA CLI 缺失时返回非零退出码；⑥ 报告与 CLI 明确 `scope=metadata-only`、`libraryRebindRequired=true`，ECO 结论改为「记录级元数据改版复验通过（非完整换型完成）」；BOM 口径收窄为原理图四项、PCB 端按实际存在字段校验（样例 PCB 无厂商料号，不声称已校验）；⑦ 自动演示 `/docs/auto-demo.html` 增加路由。上述修复均补回归断言；修复后在 `189f1c4` 上真实模式 `npm test` 4 个案例全部 PASS，三家厂商已按同一 commit、同一组样例重跑通过（`simulated=false`、`changeCount=8`、`scope=metadata-only`、残留引用 3 项如实暴露），`docs/evidence/` 已更新。

> **2026-12-19 演示视频更新**：已重新录制并发布演示视频 [BV1bDUVzxEFX](https://www.bilibili.com/video/BV1bDUVzxEFX/)（标题「如果给 AI 一块已经设计完成的电路板，让它随意修改——你敢吗？」，2026-12-19 发布，时长 2:56）；2026-12-11 发布的旧版 `BV1g1CxzSER7` 录制于修复前版本，已由新版替代。代码基准与 `docs/evidence/` 证据仍对应 `189f1c4`。

> **2026-12-18 硬化修订（请先读）**：针对代码审查发现的“复验语义偏弱”问题，本次已补齐：① 闭环复验新增 `padRemapCheck`，裁决要求的每处 PAD_NET 重映射必须恰好落实一次；② 网表保留升级为完整「器件—焊盘—网络」映射比对，不再只比较网络名集合；③ BOM 校验覆盖原理图与 PCB 双端（原理图校验型号/厂商料号/立创编号/值；PCB 端必检型号/立创编号/值，存在厂商料号时一并校验），PCB 位号缺失或重复即复验失败回滚；④ 残留引用检查改为与基线对比，能识别 UUID 形式的 `Symbol` / `Device` 残留（案例 2 实测列出 3 项：`partId` / `symbol` / `device`，仍不阻断）；⑤ 约束锁定增加字段级校验，实际写入必须与 ECO 登记的 `after` 完全一致；⑥ 事务拒绝输出目录与输入工程相同或互相包含；`--dry-run` 复验通过返回 `passed=true` 且退出码 0；修正默认输出路径；⑦ 演示服务端 / 提词器 / 分镜脚本同步为 8 行与 GD32 零重映射口径，并为本地演示服务增加 Host/Origin 校验与随机访问令牌；⑧ 真实模型调用失败现在会留证并使案例 4 失败。硬化后在最新 commit `189f1c4` 上本机以真实模式执行 `npm test`：4 个案例全部 PASS（官方 `format validate` 真实调用，案例 4 真实模型调用通过），并新增完整网表错接、UUID 残留、dry-run、目录防护、PCB 位号缺失、PAD_NET 漏改等回归断言；DeepSeek、Kimi、通义千问三家也在同一 commit `189f1c4` 上重跑通过（`simulated=false`、`changeCount=8`、残留引用 3 项如实暴露），`docs/evidence/` 已替换为最新证据。

> **2026-12-18 前次修订记录**：本次提交修复了代码审查发现的问题，包括：换型时不再覆写 BOM 的 `Name` 公式（`={Value}` 保留，授权改动由 9 行变为 8 行）、`PAD_NET` 重映射同时校验归属器件、CRLF/无末行换行保持原始字节、空提议与重复位号的处理统一、纠错重试保留首次调用记录、离线复验报告不再把 SKIPPED 写成失败、更正器件档案（GD32F103C8T6 与 STM32F103C8T6 引脚一致；XC6206P332MR 为 SOT-23-3L 且移除不成立的替代关系），并在复验报告中新增**不阻断**的旧器件库引用残留检查。**修复后曾在 commit `8de0e43` 上重新执行真实模式验证并更新证据（历史记录，该版本证据已被 `189f1c4` 重跑结果取代）**：`npm test` 4 个案例全部 PASS（`out/case02-ECO.md` 当时显示 8 行授权改动、0 违规、残留旧器件库引用 1 项如实暴露；硬化后残留检查口径为 3 项）；DeepSeek、Kimi、通义千问三家在同一 commit、同一组样例上真实调用全部通过（`simulated=false`、`changeCount=8`），该版本证据已由 `189f1c4` 重跑结果取代。2026-12-11 发布的旧演示视频录制于修复前版本（画面中为 9 行、GD32 重映射旧口径），该版本差异在 `docs/verification-log.md` 顶部如实标注，并已由 2026-12-19 重录发布的 `BV1bDUVzxEFX` 替代；静态速览页与对比图已按修复后口径更新。其中 `8de0e43` 在 `ba36a41` 之上仅额外修正 `llm.temperature` 记录字段（Kimi 实际请求参数为 1、旧记录误写为回退值 0），不改变请求参数与任何写入结果；三家已在 `8de0e43` 上按同一版本重跑并更新证据。详见 `docs/verification-log.md` 顶部修复记录。

---

## 1. 为什么做这个

官方练习教程里写了一句很关键的话：

> 「AI 生成的原理图需要人工核对网表是否正确；每次生成的网表和 BOM 可能不一样。」

现实中的硬件改版（换主控、断供替代、降本换型）不是「重新画一块板」。工程师已经验证过的板框、叠层、网络命名、器件位置、布线、BOM 立创编号，都是不能丢的资产。但让 Agent「根据新需求重新生成工程」，这些约束会被整体冲掉；让大模型直接改 `.eprj3` 文本，又会出现虚构器件、编造引脚号、破坏引用完整性。

ReSpin 的做法是把职责切开：

```
用户诉求 + 工程语义摘要
        │
        ▼
[模型提议层]  只输出结构化 ChangePlan（换哪颗料 / 换成什么 / 为什么）
        │      Schema 校验：禁止整板重生成、禁止编造坐标、档案外型号一律拒绝
        ▼
[确定性裁决层] 查离线器件档案 → 引脚信号核验 → 替代关系 / 封装一致性校验
        │      任何一条不过 → 整单拒绝，零写入
        ▼
[事务写入层] 在临时副本上做记录级精准改写（只动型号/料号/值/焊盘号）
        │
        ▼
[闭环复验层] 官方 format validate + 约束锁定断言 + 网表保留 + BOM 联动
        │
        ├─ 通过 → 原子提交为独立的新 .eprj3 工程 + 输出 ECO 报告
        └─ 不通过 → 删除副本，原工程一个字节都不变
```

**任何一处字节改动都必须在 ECO 清单里有对应授权**，否则判定违规并回滚。这是本工具与「AI 重画整板」最本质的区别。

## 2. 真实接入嘉立创EDA 的方式

| 接入点 | 具体实现 |
| --- | --- |
| `.eprj3` 文件夹工程 | 解析 `sch/**/*.esch2`、`pcb/**/*.epcb2` 的官方记录流：`{shell}\|\|{payload}\|` + LF；保留原始行，未改动行字节级不变（含 CRLF 与末行换行状态） |
| 官方 CLI | `lceda-pro doc format`（读取 199 个格式类型定义）、`lceda-pro format validate`（**每次改版后逐文件真实调用**）、`lceda-pro doctor`、`invoke` 封装 |
| 官方格式规范 | 基线工程与改版结果都依据 `TDocHead` / `TMSchComponent` / `TSchAttr` / `TNet` / `TPadNetWire` / `TPcbAttr` 等字段构造，实测 `value.ok = true` |
| 工程语义 | 器件语义图、网络集合、PAD_NET 焊盘映射、板框 POLY、几何记录指纹 |

`format validate` 的顶层 `ok` 只表示命令执行成功，本项目按官方说明以 **`value.ok`** 作为格式校验结论，并单独统计 error / warning / info。注意：单文档校验对库引用返回 `REF_UNVERIFIABLE`（info），**不能**证明器件库引用语义正确。

## 3. 安装（零第三方依赖）

```bash
# 环境要求
#   Node.js >= 20（开发机：v22.23.4）
#   嘉立创EDA专业版桌面客户端 >= V4.1.70，推荐 V4.1.118+（开发机：4.1.126.e878aa07）
#   浏览器版不支持 CLI；国内版可执行文件为 lceda-pro，国际版为 easyeda-pro
#   不需要 npm install，项目 dependencies 为空

git clone https://github.com/ricardivalme2-commits/erespin-agent.git erespin-agent
cd erespin-agent
node src/cli.mjs doctor      # 检查 CLI 版本、编辑器端点、模型配置
npm test                     # 运行 4 个测试案例
```

若 `lceda-pro` 不在 PATH，用 `LCEDA_CLI=D:/lceda-pro/lceda-pro.exe` 指定（或设置 `EASYEDA_CLI`）。
在没有 EDA 客户端的机器上做逻辑回归：`ERESPIN_OFFLINE=1 npm test`，此时官方校验会被**显式标记为 SKIPPED**，绝不伪装成通过。

**设计取舍：为什么是单语言、零第三方依赖**

这是有意选择，不是能力受限：

- **复现门槛最低**：评委只需 Node 20+，不用 `npm install`、不用 Python/pip、不用虚拟环境。`dependencies` 为空意味着没有版本漂移与供应链风险，克隆后可直接运行。
- **核心逻辑本身就是确定性的**：记录流解析、语义图构建、约束裁决、事务写入、官方 CLI 调用都只用 Node 标准库（`fs` / `child_process` / `fetch`）。模型只负责提议 `ChangePlan`，经 OpenAI Chat Completions 或 Anthropic 协议接入，协议与实现语言无关——换厂商只需改 `ERESPIN_BASE_URL` 与 `ERESPIN_MODEL`。
- **不变量更容易保证**：未改动行字节级不变、事务回滚、五维复验都在同一套代码路径完成，没有跨语言边界与序列化损耗，边界条件更可控。
- **与赛事评分口径一致**：赛事考察真实 EDA 接入、可运行案例、模型实测与验证证据，不以代码语言数量计分。

## 4. 运行命令

```bash
# 查看工程语义摘要（器件、网络、记录数）
node src/cli.mjs analyze fixtures/baseline

# 单独调用官方格式校验器
node src/cli.mjs validate fixtures/baseline/sch/Main/P1.esch2

# 完整改版：使用给定 ChangePlan，无需模型 API，评委可零配置复现
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" \
  --plan-file fixtures/scenarios/plan-mcu-swap.json \
  --out out/respin --report out/respin-report.json

# 完整改版：真实调用大模型（需先配置 .env）
cp .env.example .env        # 默认已配好 DeepSeek 基址与模型，只需填 ERESPIN_API_KEY
node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" \
  --out out/live --report out/live-report.json

# 只预览不落盘
node src/cli.mjs apply fixtures/baseline "换料" --plan-file fixtures/scenarios/plan-mcu-swap.json --dry-run

# 运行单个案例 / 全部案例
node src/cli.mjs case 2
npm test
```

`--plan-file` 传入的是**改版输入**，不是运行结果：裁决、写入、事务、官方校验、复验全部真实执行。它让没有模型 API Key 的评委也能一键复现完整闭环。

## 5. 测试案例与预期结果

| 案例 | 运行命令 | 预期结果 |
| --- | --- | --- |
| 1 · 解析 + 官方校验 + 越权拦截 | `node src/cli.mjs case 1` | 解析 97 条记录 / 6 个器件 / 15 个网络；两份记录流 `format validate` 均 0 error；含 `regenerateProject` 的计划被拒绝；回归断言覆盖 CRLF/无末行换行字节保持、空行与排版保持、空提议由裁决层拒绝、重复位号在 Schema 层与裁决层拦截（含同文件重复位号）、非空 recompute 拒绝、`PAD_NET` 重映射按器件限定作用域、`Name` 公式保留；**硬化回归**：完整焊盘-网络映射错接拦截、UUID 旧引用识别、`--dry-run` 状态一致、输出目录与输入互相包含拒绝、PCB 位号缺失回滚、PAD_NET 漏改回滚；**边界回归**：`--report` 输入工程防护与无后缀派生、`validate` 非零退出码 |
| 2 · Pin-to-Pin 换主控 | `node src/cli.mjs case 2` | 输出独立完整工程；8 行授权改动全部登记在 ECO；违规 0；完整焊盘映射与几何零变化；原理图 BOM 型号/厂商料号/立创编号/值联动；PCB 端型号/立创编号/值联动（存在厂商料号时一并校验）；`Name` 公式 `={Value}` 保留；ECO 如实列出残留的旧器件库引用（`partId` / `symbol` / `device` 共 3 项，不阻断）；原工程 SHA-256 不变；产出 `out/case02-ECO.md` |
| 3 · 幻觉拦截与事务回滚 | `node src/cli.mjs case 3` | 虚构型号在裁决层被拒、零写入；改动被锁定器件时复验失败并回滚，保留完整失败证据；两种失败下原工程字节不变 |
| 4 · 引脚重映射与模型接入 | `node src/cli.mjs case 4` | 录制回放跑通模型提议路径并在报告中标注 `simulated`；GD32F103C8T6 与原型 LQFP-48 引脚定义一致，换型为 Pin-to-Pin、0 处焊盘重映射；焊盘重映射机制由**明确标注为测试专用的合成档案** `DEMO_REMAP_MCU` 验证（2 处 PAD_NET 改写 30→42、31→43，按器件限定作用域，完整焊盘映射一致且官方校验通过）；配置真实 API 后自动执行真实调用并写 `out/model-run.json`，**真实调用失败或异常会留证并使案例 4 失败** |

本机实测（2026-12-19，最新 commit `189f1c4`，嘉立创EDA专业版 4.1.126.e878aa07，真实模式）：**4 个案例全部 PASS**（官方 `format validate` 真实调用；案例 4 真实模型调用通过）；DeepSeek `deepseek-flash` 真实模型调用（`simulated=false`）通过，`changeCount=8`，产出 `out/case04-real-model/` 与 ECO 报告。三家厂商也在同一 commit `189f1c4` 上实测全部通过（`passed=true`、`simulated=false`、`changeCount=8`、残留引用 3 项如实暴露）。详见 `docs/verification-log.md` 与 `docs/model-compat.md` 第 3 节。

## 6. 模型接入与兼容性

- 支持 **OpenAI Chat Completions 兼容协议**（覆盖多数国内外厂商，只需改 `ERESPIN_BASE_URL` / `ERESPIN_MODEL`）、**Anthropic 原生协议**，以及自研框架可走的 `custom`。
- 凭据只从环境变量读取，不写进提示词、源码或 git 提交。
- `replay` 提供者与 `fixtures/scenarios/replay-plan.json` **仅用于离线单元自测与 CI**，报告里强制标注 `simulated`，不作为参赛演示的实际运行结果。
- 赛事要求「至少实测一家厂商，注明模型名称及版本，附测试样例、预期结果及运行命令」。**已完成 3 家实测通过**：DeepSeek `deepseek-flash`（V4.1-Flash-1017）、月之暗面 Kimi `kimi-k3`、阿里云通义千问 `qwen3.8-max`，全部在**同一 commit `189f1c4` + 同一组测试样例**上跑通（`simulated=false`、`changeCount=8`、五维复验全通过、残留引用 `partId` / `symbol` / `device` 共 3 项如实暴露），记录表见 `docs/model-compat.md` 第 3 节，原始证据见 `docs/evidence/multi-model/`。少数模型强制固定采样温度时可设置 `ERESPIN_TEMPERATURE`（默认 0，不影响既有厂商）。

## 7. 提交物自查（对照赛事要求）

| 赛事要求 | 本项目对应 |
| --- | --- |
| 赛事期间新立项、原创开发 | 本仓库为本次赛事新建；核心代码原创，仅引用官方公开格式规范 |
| 两赛道均须实质接入 CLI 或 `.eprj3` | 解析真实记录流 + 逐文件调用 `lceda-pro format validate` |
| AI Agent 赛道须接入模型（主运行模式依赖大模型） | `src/llm/client.mjs` 真实 fetch 调用，多厂商可插拔；`apply` 不带 `--plan-file` 时由模型实时提议，已在 DeepSeek、Kimi、通义千问三家真实跑通（`simulated=false`）。`--plan-file` 仅为无 Key 的评委提供可复现入口，属输入源替换而非默认模式；完整论证见 `docs/submission-checklist.md` 第 2.3 节 |
| 实际可用、可复现 | 4 个案例零配置可跑；`tools/make-fixture.mjs` 可重建基线工程（合成夹具，不是真实板导出工程，见第 10 节） |
| GitHub 公开仓库 + 中文 README + 目标验收表 | `README.md` / `ACCEPTANCE.md` |
| 至少 3 个可运行测试案例 + 复现说明 | 提供 4 个，命令与预期结果见第 5 节 |
| 真实、连续 commit / PR 记录 | 本人公开仓库 [ricardivalme2-commits/erespin-agent](https://github.com/ricardivalme2-commits/erespin-agent)，已按模块分批提交并持续迭代（见第 9 节） |
| 项目演示视频 | [B 站公开演示](https://www.bilibili.com/video/BV1bDUVzxEFX/)（BV1bDUVzxEFX，2026-12-19 重录发布，时长 2:56）；分镜脚本见 `docs/demo-script.md` |
| 统一参赛话题 | `#嘉立创EDA AI生态热身赛` 已保留在本 README 与 ECO 报告中，视频标签亦含「嘉立创EDA AI生态热身赛」 |
| **赛事活动页「提交作品」正式提交** | 官方 FAQ 明确「公开展示不替代赛事页面的正式提交」；推仓库、发视频之后仍须按活动页指引填写仓库地址与视频链接，见 `docs/submission-checklist.md` |
| 完整规则对照与待办 | `docs/submission-checklist.md`（据 2026-12-08 官方 FAQ 更新） |
| 提交表单填写稿 | `docs/submission-form.md`（立项已通过，三项材料已齐，可直接复制；修复后的口径请以 README 最新修订为准） |

## 8. 输出物

- `out/<名称>/`：改版后的完整 `.eprj3` 文件夹工程（原件不被修改）。
- `out/*-report.json`：结构化 ECO 报告（模型记录、裁决、逐行变更、五维复验结论、残留旧器件引用提示）。
- `out/*-ECO.md`：人可读变更报告，含变更清单与复验结果。
- 记录级改写入保证 `git diff` 只显示真实改动行，便于评审逐行核对。

## 9. 参赛提交事项（由参赛者本人确认）

1. 在赛事页用**本人嘉立创账号**完成「报名立项」（AI Agent 赛道）：**2026-12-11 已收到立项审核通过通知**（赛道与项目名不可再改）。作品提交截止 2027-02-12；提交表单可直接参考 `docs/submission-form.md`。
2. GitHub 公开仓库：[ricardivalme2-commits/erespin-agent](https://github.com/ricardivalme2-commits/erespin-agent)。本地仓库已用参赛者本人身份按模块分批提交，不代填提交者、不伪造日期；首次推送后按真实开发节奏持续提交，不要临近截止一次性上传成品：

   ```bash
   git add <具体文件>
   git commit -m "feat/fix/docs: 做了什么"
   git push
   ```

3. 模型 API Key 已填入本地 `.env`；DeepSeek、Kimi、通义千问三家真实实测记录见 `docs/model-compat.md`（已在最新 commit `189f1c4` 上重跑更新）。若取得其他厂商凭据，可按 `docs/model-compat.md` 第 2 节在同版本上继续扩充。
4. 演示视频已重新录制并公开发布：[B 站视频](https://www.bilibili.com/video/BV1bDUVzxEFX/)（2026-12-19，时长 2:56；2026-12-11 旧版 BV1g1CxzSER7 录制于修复前口径，已由新版替代）。README 保留 `#嘉立创EDA AI生态热身赛`，新视频标签含「嘉立创EDA AI生态热身赛」，简介含项目说明、核心理念与 GitHub 仓库地址；评审期请保持公开可访问。分镜与复现方法见 `docs/demo-script.md`。
5. **在赛事活动页完成「提交作品」正式提交**——公开发布不等于提交（官方 FAQ 五·09）。按页面指引填写仓库地址、视频链接与项目说明，并确认评审期间仓库与视频持续可访问。逐项核对见 `docs/submission-checklist.md` 第 4 节。
6. 以上提交状态声明（立项通过、视频发布、活动页提交等）无法由本仓库代码自证，请参赛者本人按赛事页面实际状态自行核对后再对外表述。

## 10. 现有限制（如实说明）

- **器件库引用未随换型更新（最重要的一条）**：当前只做记录级元数据改写（`DeviceName`、型号相关 BOM 属性、`Value`、PCB 属性与 `PAD_NET` 焊盘号），不改器件库文档。`partId` 以及 `Symbol` / `Device` 等库引用 UUID 仍指向旧器件，复验会通过与换型前基线比较，在 `residualReferenceCheck`（不阻断）中如实列出这些残留（包括不含旧型号字符串的 UUID 引用）。真正换型仍须在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC；`format validate` 对单文档返回 `REF_UNVERIFIABLE`，不能替代这一步。
- **离线器件档案只覆盖已列出的关键信号**：`profiles/devices.json` 每颗器件只记录当前夹具用到的关键信号焊盘（MCU 12 个、LDO 5 个），不代表完整引脚定义、电源/模拟引脚、电气参数或真实 PCB 封装核验；“Pin-to-Pin”结论仅限档案已列出的信号。
- **基线工程是合成夹具**：随仓库提供的 `fixtures/baseline` 由 `tools/make-fixture.mjs` 按官方 `doc format` 字段构造并通过 `format validate`，不是从真实板导出的工程；真实工程上的解析兼容性仍需补充样例验证（此前的真实工程回归样例已移除）。
- **PAD_NET 重映射只改写记录**：只改焊盘号，不移动铜箔走线，也不执行 DRC；是否可以接受必须由人工在编辑器中复核。
- 只处理**离线器件档案内、已验证替代关系、同封装**的换型；跨封装换型需要同步更新 SYMBOL / FOOTPRINT 库文档，会被裁决层直接拒绝而不是冒险生成半成品。
- 精确改版的范围是型号、厂商料号、立创编号、值、PCB 属性与 PAD_NET 焊盘号；**不重新布局、不重新布线、不生成 Gerber**。
- 复验使用官方 `format validate` + 工程语义断言；ERC/DRC、导出制造文件需要 GUI 会话，`src/eda/cli.mjs` 已封装 `invoke` 接口但默认不依赖，以保证 CI 可复现。
- 随仓库提供的 `.eprj3` 索引文件是最小的可读索引；业务记录流才是被官方校验器验证过的部分。对真实用户工程，工具按目录扫描读取，不解析各家索引差异。

## 11. 目录结构

```
src/core/        记录流解析、语义图、约束锁定、引脚裁决、ECO 写入、事务、报告
src/llm/         多厂商模型客户端、ChangePlan Schema、提示词
src/eda/         lceda-pro 封装、闭环复验
src/agent.mjs    主编排      src/cli.mjs  命令行入口
profiles/        离线器件档案（模型不得编造档案外型号）
fixtures/        合法基线工程 + 5 个改版场景 + 2 个测试专用合成档案文件 + 录制回放
tools/           基线工程生成器（可一键重建）
tests/           4 个可运行测试案例
docs/            验收表、演示脚本、模型兼容记录、本机验证记录
```

## 12. 许可

MIT。作品知识产权归创作者所有。