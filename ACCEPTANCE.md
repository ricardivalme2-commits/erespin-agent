# 目标验收表 · ReSpin Agent

> #嘉立创EDA AI生态热身赛

**项目目标**：面向嘉立创EDA `.eprj3` 工程，做一个真实可用的精准增量改版 Agent——大模型只输出结构化提议，确定性内核完成裁决、记录级写入与闭环复验，保证改版不破坏任何已验证的工程约束。

**评审对照方式**：逐项运行下表中的验证命令，核对控制台输出与 `out/` 下的产物。

> **2026-12-18 修订说明**：本表已按 2026-12-18 代码修复更新验收口径（换型授权改动 8 行、GD32 为 Pin-to-Pin 无焊盘重映射、焊盘重映射由测试专用合成档案验证、新增残留旧器件引用检查）。**修复后曾在 commit `8de0e43` 上重跑真实模式并更新证据（历史记录）**：`npm test` 4 个案例全部 PASS，DeepSeek、Kimi、通义千问三家真实调用全部通过（`simulated=false`、`changeCount=8`），该版本证据后已被 `189f1c4` 重跑结果取代。2026-12-11 发布的旧演示视频录制于修复前版本（画面中为旧口径），已在 `docs/verification-log.md` 顶部如实标注；2026-12-19 已发布重录版 `BV1bDUVzxEFX`（2:56）替代。其中 `8de0e43` 在 `ba36a41` 之上仅额外修正 `llm.temperature` 记录字段（实际请求 `temperature=1`、旧记录误写为 0），不改变请求与写入结果；三家已在 `8de0e43` 上按同一版本重跑并更新证据。详见 `docs/verification-log.md` 顶部。

> **2026-12-19 边界修复（优先阅读，最新 commit `189f1c4`）**：针对第三轮与补充代码审查修复——`--report` 拒绝写入输入工程目录内，且不得与 `--out` 输出工程内任意文件（`.eprj3` 索引、记录流等，含派生 `.md`）冲突，冲突时零输出且输入不变；无 `.json` 后缀分别生成 `X` 与 `X.md`；空行与原始排版保持且锁校验覆盖非记录行；同文件重复位号不再静默覆盖并由裁决拒绝；任意非空 `recompute`（含缺字段的不完整条目）均由裁决层拒绝，Schema 不再过滤成空数组，`--plan-file` 同样回传 Schema 提示；`validate` 失败或 CLI 缺失返回非零退出码；报告与 CLI 标注 `scope=metadata-only`、`libraryRebindRequired=true`，ECO 结论改为「记录级元数据改版复验通过（非完整换型完成）」；BOM 口径收窄为原理图四项、PCB 端按实际存在字段校验；自动演示 `/docs/auto-demo.html` 路由可用。修复后已在最新 commit `189f1c4` 上重跑真实模式与三家厂商实测（均通过，`simulated=false`、`changeCount=8`），证据更新见 `docs/verification-log.md` 顶部。

> **2026-12-18 硬化修订（历史记录）**：本表后续验收口径已进一步收紧——复验新增 `padRemapCheck`（每处 PAD_NET 重映射恰好落实一次）、完整「器件—焊盘—网络」映射比对、原理图/PCB BOM 双端校验、字段级 ECO 写入一致性、UUID 形式残留引用识别（案例 2 为 `partId` / `symbol` / `device` 共 3 项，不阻断）、输出目录与输入工程互相包含防护、`--dry-run` 状态一致、真实模型失败判案例失败。硬化后在最新 commit `189f1c4` 上本机真实模式 `npm test` 4 个案例全部 PASS（官方 `format validate` 真实调用；案例 4 真实模型调用通过），三家厂商也在 `189f1c4` 上重跑通过（`passed=true`、`simulated=false`、`changeCount=8`）；`docs/evidence/` 已替换为该版本证据。

---

## 一、功能目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| F1 | 解析真实 `.eprj3` 记录流 | 识别 ≥2 份记录流、97 条记录、6 个器件、15 个网络；未改动行字节级不变（含 CRLF 与末行换行） | `node src/cli.mjs analyze fixtures/baseline`、`node src/cli.mjs case 1` | 已达成（基线为按官方格式构造的合成夹具，非真实板导出） |
| F2 | 实质接入嘉立创EDA官方 CLI | 改版前后逐文件调用 `lceda-pro format validate`，`value.ok=true`、error=0；注意该校验只验单文档格式，库引用为 `REF_UNVERIFIABLE` | `node src/cli.mjs case 1`、`out/case02-report.json → verification.cliValidation` | 已达成（最新 commit `189f1c4` 真实模式已跑通） |
| F3 | 接入大模型（AI Agent 赛道硬性要求） | 模型输出经 Schema 校验后进入裁决；记录 provider / model / version / latency；纠错重试保留首次调用记录 | `node src/cli.mjs case 4`、`docs/model-compat.md` 第 3 节 | **已达成**：DeepSeek `deepseek-flash`、Kimi `kimi-k3`、通义千问 `qwen3.8-max` 均真实调用 `simulated=false`（最新 commit `189f1c4` 重跑通过） |
| F4 | 精准增量改版，不重建工程 | 换主控仅产生 8 行授权改动（修复前为 9 行：不再覆写 `Name` 公式）；器件坐标/角度、板框、布线几何零变化；完整「器件—焊盘—网络」映射不增不减、裁决外零变化 | `node src/cli.mjs case 2`、`out/case02-ECO.md` | 已达成（本机硬化修订后复跑通过） |
| F5 | 原理图 / PCB / BOM 三端联动 | U1 型号 → `STM32F103C8T6`、立创编号 → `C8734`，PCB 属性同步；`Name` 公式 `={Value}` 保留；复验校验原理图型号/厂商料号/立创编号/值，PCB 端型号/立创编号/值（存在厂商料号时一并校验） | `node src/cli.mjs case 2` | 已达成 |
| F6 | 引脚重映射 | 测试专用合成档案 `DEMO_REMAP_MCU` 换型产生 2 处 PAD_NET 改写（30→42、31→43），按器件限定作用域，完整焊盘映射一致且仍通过官方校验；真实 GD32F103C8T6 与原型 LQFP-48 引脚一致，换型为 Pin-to-Pin（0 处重映射）；`padRemapCheck` 要求每处重映射恰好落实一次 | `node src/cli.mjs case 4`、`node src/cli.mjs case 1` | 已达成 |
| F7 | 输出完整工程变更记录 ECO | 逐行列出文件/行号/变更前后/原因，含模型记录与五维复验结论 | `out/case02-ECO.md`、`out/case02-report.json` | 已达成 |
| F8 | 如实暴露已知限制 | ECO 复验输出 `residualReferenceCheck`，按基线对比列出残留的 `partId` / `symbol` / `device` 等旧器件库引用（含 UUID 形式，`blocking:false`，需在编辑器中重绑器件库并跑 ERC/DRC） | `node src/cli.mjs case 2`、`out/case02-report.json` | 已达成 |

## 二、安全与可信目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| S1 | 拦截「整板重新生成」 | 含 `regenerateProject` 的 ChangePlan 被 Schema 拒绝并给出明确理由 | `node src/cli.mjs case 1` | 已达成 |
| S2 | 拦截模型幻觉 | 虚构型号 `AI9000_SUPER_MCU` 在裁决层被拒，零写入、无输出目录 | `node src/cli.mjs case 3` | 已达成 |
| S3 | 约束锁定 | 任何未登记在 ECO 清单里的字节改动都判违规；位号/网络/位置/板框/几何数量与基线一致；基线文件缺失也判违规 | `out/case02-report.json → verification.lockCheck` | 已达成 |
| S4 | 事务与回滚 | 复验不通过时删除临时副本、保留失败证据；克隆/提交异常也会清理临时目录并尽量恢复旧输出目录；原工程全部文件 SHA-256 前后一致 | `node src/cli.mjs case 3` | 已达成 |
| S5 | 不篡改原工程 | 所有成功/失败路径下 `fixtures/baseline` 哈希不变 | `node src/cli.mjs case 2 / 3` | 已达成 |
| S6 | 凭据安全 | API Key 仅从环境变量或本地 `.env`（已 gitignore）读取，未写入提示词、源码、日志或提交 | `.env.example`、全仓检索 `ERESPIN_API_KEY` | 已达成 |

## 三、工程与交付目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| E1 | ≥3 个可运行测试案例 | 提供 4 个，零配置可跑，含运行命令与预期结果（含回归断言） | `npm test`、`README.md 第 5 节` | 已达成（4 个） |
| E2 | 可复现的基线工程 | `tools/make-fixture.mjs` 可重建合法记录流并通过官方校验 | `node tools/make-fixture.mjs && npm test` | 已达成 |
| E3 | 零第三方依赖 | `package.json` 的 dependencies 为空；仅需 Node >=20 | `npm test`（无需 npm install） | 已达成 |
| E4 | CI 回归 | 无 EDA 客户端的环境也能跑逻辑回归，官方校验显式标注 SKIPPED | `.github/workflows/ci.yml`、`ERESPIN_OFFLINE=1 npm test` | 已达成 |
| E5 | 中文 README + 目标验收表 | 本文件与 `README.md` | — | 已达成 |
| E6 | 统一参赛话题 | README 与 ECO 报告均完整保留 `#嘉立创EDA AI生态热身赛` | 全仓检索 | 已达成 |
| E7 | 项目演示视频 | 展示使用场景、真实操作与结果、异常处理、完成情况与复现方法 | [B 站公开演示](https://www.bilibili.com/video/BV1bDUVzxEFX/)、`docs/demo-script.md` | **已达成**：2026-12-19 重录发布，时长 2:56，标签含统一话题「嘉立创EDA AI生态热身赛」，简介含 GitHub 仓库地址与项目说明；2026-12-11 旧版（3:01，录制于修复前版本）已由重录版替代 |
| E8 | 真实、连续 commit 记录 | 从立项起的真实提交，不得临近截止一次性上传 | 参赛者本人 GitHub 仓库 | 本地已按模块分批提交；首次推送与后续持续迭代由参赛者本人完成 |
| E9 | 多厂商实测记录 | 至少一家厂商**实测通过**，注明模型名称与版本，附测试样例/预期结果/运行命令 | `docs/model-compat.md` 第 3 节 | **已达成（3 家）**：DeepSeek `deepseek-flash`、Kimi `kimi-k3`、通义千问 `qwen3.8-max`，均 `simulated=false`，已在最新 commit `189f1c4` 重跑通过 |

---

## 四、本机验收结果（2026-12-19，最新 commit `189f1c4`）

- 环境：Windows / Node v22.23.4 / 嘉立创EDA专业版 `4.1.126.e878aa07`；`lceda-pro format validate` 直接可用（`doctor` 的编辑器桥接显示未连接，不影响格式校验）
- `npm test`（真实模式）→ **4 个案例全部 PASS**；`out/case02-ECO.md` 显示「结论：记录级元数据改版复验通过（非完整换型完成）」、8 行授权改动、0 违规、残留旧器件库引用 3 项（`U1 partId` / `symbol` / `device`，如实暴露、不阻断），并标注 `scope=metadata-only`、`libraryRebindRequired=true`
- DeepSeek `deepseek-flash` 真实模型调用（`simulated=false`）→ **通过**：`passed=true`、`changeCount=8`、`format validate` 0 error、约束锁定字段级 0 违规、完整「器件—焊盘—网络」映射零变化、`padRemapCheck` 通过、BOM 双端校验通过（联动 `C8734`，PCB 端按实际存在字段）；`scope=metadata-only`、`libraryRebindRequired=true`；`out/model-run.json`
- 三家厂商在**同一 commit `189f1c4`、同一组样例**上重跑：DeepSeek `deepseek-flash`（5158 ms，`llm.temperature=0`）、Kimi `kimi-k3`（10174 ms，`ERESPIN_TEMPERATURE=1`，`llm.temperature=1`）、通义千问 `qwen3.8-max`（17453 ms，`llm.temperature=0`）全部 `passed=true`、`simulated=false`、`changeCount=8`，五维复验全通过、残留引用 3 项如实暴露；证据已归档 `docs/evidence/multi-model/`
- 官方校验：两份记录流 `value.ok=true`、error 0；`format validate` 只验单文档格式，库引用为 `REF_UNVERIFIABLE`
- 完整输出见 `docs/verification-log.md`

### 2026-12-09 修复前版本（历史记录，供对照）

- `npm test` → **4 个案例全部 PASS**；`ERESPIN_OFFLINE=1 npm test` → 4 个案例全部 PASS，官方校验标记 SKIPPED
- DeepSeek `deepseek-flash` 真实模型调用 → 通过（当时为 9 行授权改动）；该版本证据已被 2026-12-18 后续重跑结果取代

## 五、未达成项与后续动作

| 未完成项 | 原因 | 谁来做 | 截止前动作 |
| --- | --- | --- | --- |
| 更多厂商实测（兼容性加分项） | 当前实测通过 3 家，已满足硬性门槛 | 参赛者本人 | 取得其他厂商凭据后，基于**最新同一 commit** 按 `docs/model-compat.md` 第 2 节扩充记录表 |
| 真实工程样例回归 | 之前的真实工程样例已移除，基线为合成夹具 | 参赛者本人 | 补充一份可公开的真实导出工程（脱敏）作为回归样例，并复核解析兼容性 |
| 社区推广（加分项） | — | 参赛者本人 | 可选维护 description / topics / Star |

> 说明：本表中的「待参赛者完成」项均为赛事规则明确要求本人完成的事项，不能由工具代劳，也不应以预设结果冒充。