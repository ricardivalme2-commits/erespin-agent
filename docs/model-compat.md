# 模型接入与协议验证

## 接入方式

| 协议 | 配置 | 说明 |
| --- | --- | --- |
| OpenAI Chat Completions 兼容 | `ERESPIN_PROVIDER=openai`（默认，有 Key 时）、`ERESPIN_BASE_URL`、`ERESPIN_API_KEY`、`ERESPIN_MODEL` | 国内厂商（DeepSeek、通义千问、Kimi 等）与任何 OpenAI 兼容端点统一走此协议：`POST {baseURL}/chat/completions`，`Authorization: Bearer <key>` |
| 录制回放 | `ERESPIN_PROVIDER=replay` + `ERESPIN_REPLAY_FILE` | 仅用于离线自测与 CI，报告标注 `simulated`，不计入实测厂商 |

凭据从环境变量读取，其次从仓库根目录 `.env` 读取（显式环境变量优先）。读取逻辑在 `src/llm/client.mjs`，不修改 `process.env`；`.env` 在 `.gitignore` 中，仓库与报告中不保存任何 Key。

仅支持 OpenAI 兼容协议。未支持或未知的 `ERESPIN_PROVIDER` 会在发请求前直接报 `不支持的 ERESPIN_PROVIDER: ...`。`.env.example` 给出 DeepSeek（默认）、阿里云通义千问（`https://dashscope.aliyuncs.com/compatible-mode/v1` / `qwen3.8-max`）、月之暗面 Kimi（`https://api.moonshot.cn/v1` / `kimi-k3`）的配置示例。

## 实际使用方式

```bash
export ERESPIN_PROVIDER=openai
export ERESPIN_BASE_URL=<厂商兼容端点>
export ERESPIN_API_KEY=<Key>
export ERESPIN_MODEL=<模型名>
# 个别模型只接受固定 temperature（如 Kimi 只接受 1）时设置
# export ERESPIN_TEMPERATURE=1

node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6，保留全部已验证约束" \
  --out out/compat-run --report out/compat-run.json
```

报告的 `llm` 字段记录 `provider / model / version / latencyMs / temperature / usage / simulated / error`。真实模型调用需要用户自行配置有效 Key；仓库证据不保存 Key，但包含三家国内厂商的真实模型运行报告（`docs/evidence/real-deepseek-stm32ruler/`、`real-qwen-music-u4/`、`real-kimi-passkey-ldo1/`）：DeepSeek `deepseek-v4-pro` 在 STM32Ruler 上 `latencyMs=4681`、tokens 7,387；通义千问 `qwen3.8-max` 在 MusicPlayer 上 `latencyMs=43,221`、tokens 12,873；Kimi `kimi-k3`（`temperature=1`）在 RealPassKeyBand 上 `latencyMs=9,090`、tokens 8,882；三条均 `passed=true`、重绑 `applied`、DRC 新增阻断 0。模型是否可用的唯一依据是在自己工程上实际运行 `apply` 的输出。

## 案例 7 的本机 mock 覆盖

案例 7 使用本机 `node:http` mock 服务（不访问外网、不需要真实 Key）验证：

- 请求路径 `/chat/completions`、`Authorization: Bearer` 头、`messages` 的 system/user 组装、`model` 与 `temperature` 字段；
- 响应 `choices[0].message.content` 与 `usage` 原样保留到 `llm.record`（`version` 取响应的 `model`，`simulated=false`）；
- `ERESPIN_TEMPERATURE` 覆盖生效（如 Kimi 的 `temperature=1`）；
- 未知 provider 直接报错且不向服务端发请求；
- HTTP 错误（如 `HTTP 400 invalid temperature: only 1 is allowed for this model`）带状态码与响应体摘要透出；
- 同一案例还验证器件档案：订货后缀别名归一（`ME6211C33M5G-N` → `ME6211C33M5G`）、TSOT-23-5 与 SOT-23-5 显式共焊盘兼容（`altPackages`）、RT9080-33GJ5 → ME6211C33M5G 的 5 信号同焊盘映射，封装不同仍拒绝。

## 合成夹具上的真实模型调用

`fixtures/baseline` 上的自动真实模型测试在 `npm test` 的案例 4 里：配置了 `ERESPIN_API_KEY` / `ERESPIN_MODEL` 时会自动执行并写入 `out/model-run.json`；未配置时跳过。CI 与 `docs/evidence/test-run.log` 的测试运行未配置模型，案例 4 记为跳过。

## 失败时的行为

- 模型输出不是合法 JSON：给一次纠错重试；仍失败则在 `stage: plan` 终止并给出原因。
- 输出不符合 `ChangePlan` Schema（字段缺失、位号不存在、含未知字段）：同样给一次纠错重试；仍失败则终止，不写入。
- 模型调用异常（余额不足、鉴权失败、超时、网络错误）：错误写入报告的 `llm.error`，零写入，退出码 1。
- 模型提议被裁决层拒绝（档案外型号、未登记替代、跨封装、要求整板重生成）：报告记录拒绝理由，零写入。
