# 开发记录与验收依据

## 时间线

仓库创建于 2026-12-09。[第一笔可见提交](https://github.com/ricardivalme2-commits/erespin-agent/commit/957ac4a7809a2235e04e1e4d1d9ec692a9523833)已包含 86 个文件、31,254 行新增。旧版[测试记录](verification-log.md)包含 12 月 22 日的结果。到[检查基线 8607ffd](https://github.com/ricardivalme2-commits/erespin-agent/tree/8607ffdb472e23514be7a06bd456ed0f2ca42d4f)为止，主分支有 8 笔提交，作者日期集中在 12 月 23–24 日。历史报告可以说明当时记录的结果，无法还原首次导入之前的逐步开发过程。现有历史保持原样。

2026-12-25 的修订按实际工作分开提交。可用 `git log --oneline 8607ffd..HEAD` 和 `git diff 8607ffd..HEAD -- src tests tools` 查看修改。下表中的检查编号与[独立回归工具](../tools/check-regressions.mjs)一致。

| 编号 | 修复及可观察结果 | 验证 |
| --- | --- | --- |
| A、D | 对照目标 VIN 上下限及压差，5V5 允许、5V8 拒绝。无法识别 VOUT_A 时板载匹配为 null | 案例 5，回归 A、D |
| B | 同步 PCB 独立 DeviceName 与嵌套名称，逐字段复核。U1 共 9 行，保留 3 项待重绑库引用 | 案例 1、2、6，回归 B |
| C | 两份报告共同预检。重复命令保留原报告，明确替换后原件可从备份读取 | 案例 10，回归 C 及备份断言 |
| E、F | 客户端缺失时普通模式标注仅元数据，严格检查不能通过。调试堆栈保留在错误 JSON 内 | 案例 10、11，回归 E、F |
| G、L | 1 mF 换算为 1000 µF。按同板和地网识别电容，实例缺值时读取对应 DEVICE，未解析者单列 | 案例 5、9，回归 G、L |
| H | 未知型号拒绝不能冒充锁定保护。按代码、位号、阶段与事务状态核分 | 案例 12，回归 H 与同题测试 |
| I | 原始授权独立于模型。仅要求 U2 时拒绝 U1 计划。另测目标冲突、预览、白名单、保护和歧义 | 回归 I 及本机模拟 |
| J | 离线测试屏蔽模型配置。案例 4 实时调用改为显式开启 | 回归 J，本机回环服务计数为 0 |
| K | 后处理保留更改时必须重新检查文件、网表、焊盘映射与规则结果。缺失最终检查不能显示 eda-checked | 回归 K 模拟 changed 状态。此次未实跑自动布线、换封装或存量修复作业 |

器件档案新增 TLV75533PDBVR。引脚和工作范围依据 [TI 数据手册](https://www.ti.com/lit/ds/symlink/tlv755p.pdf)与[订货型号](https://www.ti.com/product/TLV755P/part-details/TLV75533PDBVR)，[料号 C404027](https://www.lcsc.com/product-detail/C404027.html)用于查询。该候选仅经静态档案和边界测试。新增逐板引脚覆盖提示。若板上所接焊盘超出档案，须逐项对照原厂资料。

## 可核查的输出

- Windows、Node.js v24.24.0。[纯离线](evidence/2026-12-25/offline.txt)和[安装客户端的格式检查](evidence/2026-12-25/with-format.txt)各 12/12。两组均未使用付费模型。另有 [12 项回归观测](evidence/2026-12-25/regressions.json)，其中 L 使用公开 MusicPlayer。输出中的 `reproduced=false` 表示该问题没有再次出现。
- [同题模型测试](model-results-2026-12-25.json)使用 `280ea55` 和相同的 6 个请求。每家 3 个换型计划写入副本、2 个裁决拒绝、1 个锁定回滚。测试在合成夹具上执行，关闭 EDA 调用。仅能反映单轮表现。耗时为各案例运行时间之和，含 CLI 开销，未计入案例间隔。Token 依据厂商响应统计。
- [MusicPlayer 输入](evidence/2026-12-25/music-input.json)和[报告](evidence/2026-12-25/music-report.json)来自 `090704a`。本轮采用固定版本源码副本和预置计划，实际运行 `node tools/reproduce-music.mjs out/music-final --local=../music-data/MusicPlayer`。输入文件在执行前后分别核对。未将第三方工程提交到本仓库。

| 模型 | 符合预期 | 输入 Token | 输出 Token | 累计耗时 |
| --- | ---: | ---: | ---: | ---: |
| deepseek-v4-pro | 6/6 | 28,163 | 6,085 | 91.119 s |
| qwen3.8-max | 6/6 | 31,869 | 4,758 | 103.227 s |
| kimi-k3 | 6/6 | 27,222 | 2,568 | 57.388 s |

## 真实工程复验

客户端为嘉立创 EDA 专业版 4.1.126.e878aa07，半离线模式，端点连接正常且版本匹配。早期试跑因等待接口成功返回时省略 `pendingManifest` 而停止。修订后要求接口确认成功，遇到显式未完成状态继续等待，关会话再从磁盘核对探测实例和关联库文档。两次完整运行耗时分别为 187.852 秒、192.293 秒。归档采用第二次。工作目录下的临时无界面会话均已关闭。

U4 改写 3 行，重绑改写 28 行并新增 6 份嵌入文档。已接网焊盘覆盖 4/4。最终 ERC/DRC 仍有原理图 ATTRMATCHCODE 和 PCB Netlist Error / Import Changes 各一项，新增阻断和警告均为 0。8 份格式检查继承 4 条错误，新增 0。

3V3 的 10 颗对地电容整网标称合计 40.6 µF。VIN 仅有网络名，实际输入电压未得到验证。LP5907 额定输出电流较原器件下降，仍须确认峰值负载、稳定性和关断时序。存量违规、固件、热性能及实板表现没有签核。
