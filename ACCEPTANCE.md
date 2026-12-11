# 目标验收表 · ReSpin Agent

> #嘉立创EDA AI生态热身赛

**项目目标**：面向嘉立创EDA `.eprj3` 工程，做一个真实可用的精准增量改版 Agent——大模型只输出结构化提议，确定性内核完成裁决、记录级写入与闭环复验，保证改版不破坏任何已验证的工程约束。

**评审对照方式**：逐项运行下表中的验证命令，核对控制台输出与 `out/` 下的产物。

---

## 一、功能目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| F1 | 解析真实 `.eprj3` 记录流 | 识别 ≥2 份记录流、97 条记录、6 个器件、15 个网络；未改动行字节级不变 | `node src/cli.mjs analyze fixtures/baseline`、`node src/cli.mjs case 1` | 已达成 |
| F2 | 实质接入嘉立创EDA官方 CLI | 改版前后逐文件调用 `lceda-pro format validate`，`value.ok=true`、error=0 | `node src/cli.mjs case 1`、`out/case02-report.json → verification.cliValidation` | 已达成 |
| F3 | 接入大模型（AI Agent 赛道硬性要求） | 模型输出经 Schema 校验后进入裁决；记录 provider / model / version / latency | `node src/cli.mjs case 4`、`docs/model-compat.md` 第 3 节 | **已达成**：DeepSeek `deepseek-flash` 真实调用 `simulated=false`，完整闭环 `passed=true` |
| F4 | 精准增量改版，不重建工程 | 换主控仅产生 9 行授权改动；器件坐标/角度、板框、布线几何零变化；网络名集合不增不减 | `node src/cli.mjs case 2`、`out/case02-ECO.md` | 已达成 |
| F5 | 原理图 / PCB / BOM 三端联动 | U1 型号 → `STM32F103C8T6`、立创编号 → `C8734`，PCB 属性同步 | `node src/cli.mjs case 2` | 已达成 |
| F6 | 引脚重映射 | GD32 换型产生 2 处 PAD_NET 改写（30→42、31→43），网络名集合不变且仍通过官方校验 | `node src/cli.mjs case 4` | 已达成 |
| F7 | 输出完整工程变更记录 ECO | 逐行列出文件/行号/变更前后/原因，含模型记录与四维复验结论 | `out/case02-ECO.md`、`out/case02-report.json` | 已达成 |

## 二、安全与可信目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| S1 | 拦截「整板重新生成」 | 含 `regenerateProject` 的 ChangePlan 被 Schema 拒绝并给出明确理由 | `node src/cli.mjs case 1` | 已达成 |
| S2 | 拦截模型幻觉 | 虚构型号 `AI9000_SUPER_MCU` 在裁决层被拒，零写入、无输出目录 | `node src/cli.mjs case 3` | 已达成 |
| S3 | 约束锁定 | 任何未登记在 ECO 清单里的字节改动都判违规；位号/网络/位置/板框/几何数量与基线一致 | `out/case02-report.json → verification.lockCheck` | 已达成 |
| S4 | 事务与回滚 | 复验不通过时删除临时副本、保留失败证据；原工程全部文件 SHA-256 前后一致 | `node src/cli.mjs case 3` | 已达成 |
| S5 | 不篡改原工程 | 所有成功/失败路径下 `fixtures/baseline` 哈希不变 | `node src/cli.mjs case 2 / 3` | 已达成 |
| S6 | 凭据安全 | API Key 仅从环境变量或本地 `.env`（已 gitignore）读取，未写入提示词、源码、日志或提交 | `.env.example`、全仓检索 `ERESPIN_API_KEY` | 已达成 |

## 三、工程与交付目标

| # | 立项目标 | 验收标准（可核验） | 验证命令 / 证据 | 状态 |
| --- | --- | --- | --- | --- |
| E1 | ≥3 个可运行测试案例 | 默认提供 4 个零配置案例；另有 1 个真实工程格式兼容案例（需自备工程） | `npm test`、`ERESPIN_REAL_PROJECT=... npm test`、`README.md 第 5 节` | 已达成（4 + 1 可选，实测 5/5 PASS） |
| E2 | 可复现的基线工程 | `tools/make-fixture.mjs` 可重建合法记录流并通过官方校验 | `node tools/make-fixture.mjs && npm test` | 已达成 |
| E3 | 零第三方依赖 | `package.json` 的 dependencies 为空；仅需 Node >=20 | `npm test`（无需 npm install） | 已达成 |
| E4 | CI 回归 | 无 EDA 客户端的环境也能跑逻辑回归，官方校验显式标注 SKIPPED | `.github/workflows/ci.yml`、`ERESPIN_OFFLINE=1 npm test` | 已达成 |
| E5 | 中文 README + 目标验收表 | 本文件与 `README.md` | — | 已达成 |
| E6 | 统一参赛话题 | README 与 ECO 报告均完整保留 `#嘉立创EDA AI生态热身赛` | 全仓检索 | 已达成 |
| E7 | 项目演示视频 | 展示使用场景、真实操作与结果、异常处理、完成情况与复现方法 | [B 站公开演示](https://www.bilibili.com/video/BV1g1CxzSER7/)、`docs/demo-script.md` | **已达成**：2026-12-11 公开发布，时长 3:01，简介保留统一话题与复现方法 |
| E8 | 真实、连续 commit 记录 | 从立项起的真实提交，不得临近截止一次性上传 | 参赛者本人 GitHub 仓库 | 本地已按模块分批提交；首次推送与后续持续迭代由参赛者本人完成 |
| E9 | 多厂商实测记录 | 至少一家厂商**实测通过**，注明模型名称与版本，附测试样例/预期结果/运行命令 | `docs/model-compat.md` 第 3 节 | **已达成（1 家）**：DeepSeek `deepseek-flash` 实测通过，记录表与运行证据齐全 |

---

## 四、本机验收结果（2026-12-09）

- 环境：Windows / Node v22.23.4 / 嘉立创EDA专业版 `4.1.126.e878aa07` / `lceda-pro doctor connected:true`
- `npm test` → **4 个案例全部 PASS**
- `ERESPIN_OFFLINE=1 npm test`（无 EDA CLI 的 CI 场景）→ **4 个案例全部 PASS**，官方校验标记 SKIPPED
- DeepSeek `deepseek-flash` 真实模型调用（`simulated=false`）→ **通过**：`passed=true`、9 行授权改动、`format validate` 0 error、约束锁定 0 违规、BOM 联动 `C8734`；证据见 `out/compat-deepseek.json` 与 `docs/model-compat.md` 第 3 节
- 完整输出见 `docs/verification-log.md`

## 五、未达成项与后续动作

| 未完成项 | 原因 | 谁来做 | 截止前动作 |
| --- | --- | --- | --- |
| 更多厂商实测（兼容性加分项） | 当前实测通过 1 家，已满足硬性门槛 | 参赛者本人 | 取得其他厂商凭据后，基于**当前同一 commit** 按 `docs/model-compat.md` 第 2 节扩充记录表 |
| 赛事活动页正式提交 | 公开展示不替代活动页提交 | 参赛者本人 | 按 `docs/submission-form.md` 三项材料在活动页提交，提交后保持仓库与视频可访问 |
| 更多厂商实测 / 社区推广（加分项） | 当前实测 1 家已满足硬门槛 | 参赛者本人 | 取得凭据后按同一 commit 重跑；可选维护 description / topics / Star |

> 说明：本表中的「待参赛者完成」项均为赛事规则明确要求本人完成的事项，不能由工具代劳，也不应以预设结果冒充。
