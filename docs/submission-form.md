# 赛事提交表单填写稿 · ReSpin Agent

> #嘉立创EDA AI生态热身赛

**状态**：2026-12-11 已收到立项审核通过通知；赛道 **AI Agent 赛道（Agent / Skill / Workflow）**，赛道提交后不可修改。
**作品提交截止**：2027-02-12。以下文案可直接复制到活动页「提交作品」表单，视频链接待发布后替换占位符。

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

仓库现状（2026-12-11 核验）：**Public**、MIT 许可、默认分支 `main`、12 条真实连续提交，最新提交 `c8787cf`（含提交表单文案与仓库状态更新）。README、验收表、4 个测试案例、DeepSeek 实测证据均已公开，CI 在 `c8787cf` 上结论为 success。

## 4. 项目演示视频

> ⚠️ 当前尚未录制发布；请在赛事活动页提交前完成录制并公开，把下面占位符换成真实链接。

```text
【待填：公开发布后的视频链接】
```

推荐发布标题：

```text
【嘉立创EDA AI生态热身赛】ReSpin Agent：.eprj3 精准增量改版 Agent 演示
```

简介末尾须原样保留纯文本话题：`#嘉立创EDA AI生态热身赛`。录制方法、9 镜分镜、字幕/旁白要点见 `docs/demo-script.md`；可用 `node tools/demo-server.mjs` + `docs/auto-demo.html` 自动演示播放器一镜到底录制，约 3:50。视频须覆盖：使用场景、真实操作与可核验结果、条件变化/异常处理、完成情况与现有限制、复现方法。

## 5. 立项目标完成情况简述（可直接复制）

```text
ReSpin Agent 面向嘉立创EDA .eprj3 工程实现精准增量改版，已按立项目标完成：

1. 解析真实 .esch2 / .epcb2 记录流（97 条记录、6 个器件、15 个网络），改版前后逐文件调用 lceda-pro format validate，value.ok=true、error=0，未改动行字节级不变。
2. 主运行模式由大模型驱动：模型只输出结构化 ChangePlan，确定性内核负责器件档案裁决、引脚信号核验、事务写入与闭环复验。已在深度求索 DeepSeek deepseek-flash（DeepSeek-V4.1-Flash-1017）上真实实测通过（simulated=false、passed=true、9 行授权改动、4256 ms），低成本模型下仍跑通完整闭环。
3. 实现 Pin-to-Pin 换主控、同封装替代、GD32 引脚重映射（PAD_NET 30→42、31→43）、原理图/PCB/BOM 联动（立创编号 C8734），并输出逐行 ECO 报告；网表集合与几何零变化。
4. 对「整板重新生成」「虚构型号」「锁定器件改动」均能拦截、零写入并事务回滚，原工程 SHA-256 不变；幻觉拦截与回滚正是为模型输出不确定性而设计。
5. 交付 4 个可运行测试案例（npm test 全 PASS）、中文 README、目标验收表、MIT 许可与 CI，零第三方依赖，Node 20+ 可复现。

现有限制：仅支持离线器件档案内、已验证替代关系、同封装的换型；不重新布局布线、不生成 Gerber；ERC/DRC 需 GUI 会话。9 镜演示视频展示真实终端运行、异常处理与复现方法，发布后链接填于本表单。
```

### 5.1 短版（若表单有字数限制）

```text
ReSpin Agent 已完成 .eprj3 精准增量改版 Agent：模型只输出 ChangePlan，确定性内核完成裁决、写入与闭环复验；DeepSeek deepseek-flash 真实调用通过（9 行授权改动、format validate 0 error、网表零变化）；幻觉拦截与事务回滚有效；4 个测试案例 PASS，MIT 开源可复现。现有限制：仅支持档案内同封装换型，不重新布局布线、不生成 Gerber。
```

---

## 6. 提交前最后核对

- [ ] 视频已公开、链接已替换占位符，评审期不删除
- [ ] 视频简介/话题含完整 `#嘉立创EDA AI生态热身赛`
- [ ] 仓库 Public 且最新提交 `c8787cf` 可访问（提交后若回填视频链接，需再产生新 commit 并 push）
- [ ] 以上三项材料填入活动页后，**点击正式提交**——公开展示不替代活动页提交
- [ ] 保留提交成功截图/页面状态备查
