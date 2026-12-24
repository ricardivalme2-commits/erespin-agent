# 故障排查

## 先确认运行环境

```bash
node --version
node src/cli.mjs doctor
npm run test:offline
```

Node.js 需为 20 或以上。离线测试会跳过编辑器检查。真实编辑器检查需安装嘉立创EDA专业版，并让 `lceda-pro` 可从 PATH 找到，或通过 `LCEDA_CLI` 指定可执行文件路径。

## 模型调用失败

- 查看报告 `llm.error` 和 CLI 的 `diagnostics`。检查 `ERESPIN_BASE_URL`、`ERESPIN_MODEL`、凭据是否配置及账户额度。不要在问题单中粘贴凭据。
- 使用回放时显式设置 `ERESPIN_PROVIDER=replay` 和 `ERESPIN_REPLAY_FILE=fixtures/scenarios/replay-plan.json`。也可使用 `--plan-file` 运行指定计划。
- Kimi 示例使用 `ERESPIN_TEMPERATURE=1`。超时可通过 `ERESPIN_TIMEOUT_MS` 调整。模型输出被拒绝时检查报告中的计划与裁决理由。

## 检查被跳过或失败

- 查看 `completion` 与 `verification`。`ERESPIN_OFFLINE=1` 会跳过编辑器相关检查，格式校验与 DRC 的完成状态需单独确认。
- `--rebind-library` 需要编辑器能识别工程并找到目标器件。查看 `libraryRebind.status` 和 `reason`。
- `--require-eda-checks` 在检查不完整时返回非零退出码。检查输出目录和报告，修复环境后使用新的输出目录重试。
- 对比 `editorDrc` 的新增项和基线项。已有违规仍需人工处理，电气与实板验证需另行完成。

## 输出目录已存在

换一个 `--out` 路径。确需替换时使用 `--replace-output`，并检查报告中的备份路径。需要复现问题时附上最小工程、命令、版本和已去除凭据的报告。
