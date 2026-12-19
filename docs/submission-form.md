# 赛事提交表单填写稿 · ReSpin Agent

> #嘉立创EDA AI生态热身赛

**状态**：2026-12-11 已收到立项审核通过通知；赛道 **AI Agent 赛道（Agent / Skill / Workflow）**，赛道提交后不可修改。
**作品提交截止**：2027-02-12。以下文案可直接复制到活动页「提交作品」表单；三项材料已齐。

> **2026-12-19 视频更新**：演示视频已重录发布为 [BV1bDUVzxEFX](https://www.bilibili.com/video/BV1bDUVzxEFX/)（2:56，标题「如果给 AI 一块已经设计完成的电路板，让它随意修改——你敢吗？」，UP 主「蚝油稻鲤」），替代 2026-12-11 修复前录制版；如赛事活动页已提交表单中仍为旧视频链接，请同步更新。

> **2026-12-19 边界修复**：已修复第三轮与补充审查问题（`--report` 防覆盖输入工程且不得与输出工程内 `.eprj3` 索引/记录流冲突、无后缀派生、空行/排版保持、同文件重复位号拒绝、任意非空 recompute（含不完整条目）拒绝且 `--plan-file` 回传 Schema 提示、`validate` 非零退出码、报告标注 `scope=metadata-only` / `libraryRebindRequired=true` 与 BOM 实际校验字段范围、自动演示路由；实测日期标注更正为 12-19）。**已在最新 commit `189f1c4` 上重跑真实模式 `npm test`（4 案例 PASS、DeepSeek 真实调用通过）与三家厂商实测（全部通过、`simulated=false`、`changeCount=8`），证据更新为 `189f1c4` 版本。**

> **2026-12-18 修订说明（历史记录）**：本稿已按 2026-12-18 两轮代码修复更新（换型 8 行授权改动、GD32 为 Pin-to-Pin 0 处焊盘重映射、焊盘重映射由测试专用合成档案验证；硬化后新增 `padRemapCheck`、完整「器件—焊盘—网络」映射、BOM 原理图/PCB 双端校验、字段级锁定、UUID 残留识别 3 项、输出目录防护与 `--dry-run` 一致性）。**硬化后已在最新 commit `189f1c4` 上重跑真实模式 `npm test`（4 案例 PASS、DeepSeek 真实调用通过、`changeCount=8`）与三家厂商实测（全部通过、`simulated=false`、`changeCount=8`），证据已替换为 `189f1c4` 版本。**

---

## 1. 赛道

```text
AI Agent 赛道（Agent / Skill / Workflow）
```

## 2. 项目名称

```text
ReSpin Agent
```

## 3. GitHub 公开仓库地址

```text
https://github.com/ricardivalme2-commits/erespin-agent
```

仓库现状（2026-12-19 更新）：**Public**、MIT 许可、默认分支 `main`；最新代码提交 `189f1c4`，提交已按开发节奏分批推送；README、验收表、4 个测试案例、三家厂商实测证据均已公开，CI 状态以仓库 Actions 徽章为准。

## 4. 项目演示视频

```text
https://www.bilibili.com/video/BV1bDUVzxEFX/
```

2026-12-19 已公开发布并核验：B 站 BV1bDUVzxEFX，标题「如果给 AI 一块已经设计完成的电路板，让它随意修改——你敢吗？」，UP 主「蚝油稻鲤」，时长 2:56；视频页可公开访问，标签含「嘉立创EDA AI生态热身赛」「嘉立创EDA」，简介含项目说明、核心理念「让 AI 负责思考，让工程始终可控」、GitHub 仓库地址与复现入口。评审期请保持公开、不下架。

2026-12-11 曾发布旧版 BV1g1CxzSER7（3:01），录制于代码修复前版本；已由 2026-12-19 重录版替代，旧版口径差异见 `docs/verification-log.md`。录制方法、9 镜分镜、字幕/旁白要点见 `docs/demo-script.md`；视频覆盖使用场景、真实操作与可核验结果、条件变化/异常处理、完成情况与现有限制、复现方法。

## 5. 立项目标完成情况简述（可直接复制）

```text
ReSpin Agent 面向嘉立创EDA .eprj3 工程实现精准增量改版，已按立项目标完成：

1. 解析 .esch2 / .epcb2 记录流（基线夹具 97 条记录、6 个器件、15 个网络），改版前后逐文件调用 lceda-pro format validate，value.ok=true、error=0，未改动行字节级不变（含 CRLF 与末行换行）。说明：format validate 只校验单文档格式，库引用为 REF_UNVERIFIABLE；基线工程为按官方格式构造的合成夹具。
2. 主运行模式由大模型驱动：模型只输出结构化 ChangePlan，确定性内核负责器件档案裁决、引脚信号核验、事务写入与闭环复验。已在深度求索 DeepSeek deepseek-flash（DeepSeek-V4.1-Flash-1017）、月之暗面 Kimi kimi-k3、阿里云通义千问 qwen3.8-max 上真实实测通过（simulated=false、passed=true、changeCount=8；三家均在同一 commit 189f1c4、同一组样例上重跑通过）。
3. 实现 Pin-to-Pin 换主控（CH32V203C8T6 → STM32F103C8T6 / GD32F103C8T6，同 LQFP-48 引脚定义）、原理图/PCB/BOM 联动（立创编号 C8734），并输出逐行 ECO 报告；8 行授权改动、网表集合与几何零变化。焊盘重映射机制由测试专用合成档案（虚构器件 DEMO_REMAP_MCU）验证 2 处 PAD_NET 改写 30→42、31→43，按器件限定作用域，不冒充真实器件数据。
4. 对「整板重新生成」「虚构型号」「锁定器件改动」均能拦截、零写入并事务回滚，原工程 SHA-256 不变；幻觉拦截与回滚正是为模型输出不确定性而设计。
5. 交付 4 个可运行测试案例（npm test 全 PASS，无 EDA 客户端环境显式 SKIPPED 官方校验）、中文 README、目标验收表、MIT 许可与 CI，零第三方依赖，Node 20+ 可复现。

现有限制：当前只做记录级元数据改写，器件库引用（partId / Symbol / Device UUID）未随换型更新，ECO 报告会如实列出残留并提示在嘉立创EDA中重绑目标器件库与执行 ERC/DRC；仅支持离线器件档案内、已验证替代关系、同封装的换型；PAD_NET 重映射不改写铜箔走线、不做 DRC；不重新布局布线、不生成 Gerber。2026-12-19 重录的演示视频已公开发布（BV1bDUVzxEFX，2:56），展示真实终端运行、异常处理与复现方法，链接见本表单第 4 节；2026-12-11 旧版（录制于修复前版本）已由新版替代。
```

### 5.1 短版（若表单有字数限制）

```text
ReSpin Agent 已完成 .eprj3 精准增量改版 Agent：模型只输出 ChangePlan，确定性内核完成裁决、写入与闭环复验；DeepSeek deepseek-flash、Kimi kimi-k3、通义千问 qwen3.8-max 三家真实调用通过（同一 commit 189f1c4、simulated=false；8 行授权改动、format validate 0 error、完整网表与 BOM 双端复验通过、残留引用 3 项如实提示为记录级元数据改版、需人工重绑器件库）；幻觉拦截与事务回滚有效；ECO 如实提示器件库引用需在编辑器中重绑；4 个测试案例 PASS，MIT 开源可复现。现有限制：仅支持档案内同封装换型，不重新布局布线、不生成 Gerber。
```

---

## 6. 提交前最后核对

- [x] 视频已公开、链接已替换占位符，评审期不删除
- [x] 视频标签含「嘉立创EDA AI生态热身赛」，README 保留 `#嘉立创EDA AI生态热身赛`
- [x] 仓库 Public 且提交记录可访问；视频链接已回填并通过新的真实提交推送
- [x] 以上三项材料填入活动页后，**点击正式提交**（2026-12-11 已完成正式提交）
- [ ] 保留提交成功截图/页面状态备查
- [x] 修复后按最新 commit 重跑真实模式与厂商实测并更新证据（2026-12-19 已在 `189f1c4` 上完成，见 `docs/verification-log.md` 顶部）