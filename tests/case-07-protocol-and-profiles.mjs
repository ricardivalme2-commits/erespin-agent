import { createServer } from 'node:http';
import { assert } from './harness.mjs';
import { chat } from '../src/llm/client.mjs';
import { loadProfiles, canonicalDeviceName, deviceProfile, packagesCompatible, mapSignals } from '../src/core/pinmap.mjs';

const ENV_KEYS = [
  'ERESPIN_PROVIDER', 'ERESPIN_BASE_URL', 'ERESPIN_API_KEY', 'ERESPIN_MODEL',
  'ERESPIN_TEMPERATURE', 'ERESPIN_TIMEOUT_MS', 'ERESPIN_REPLAY_FILE',
];

function setEnv(values) {
  for (const key of ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
}

/** 用本机 mock 服务检查 OpenAI 兼容协议（国内厂商统一走此协议）的请求形状与响应解析（不访问外网、不需要真实 Key）。 */
async function withMockServer(fn) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw || '{}'); } catch { body = null; }
      requests.push({ url: req.url, headers: req.headers, body });
      const send = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (req.url === '/v1/chat/completions') {
        if (body?.messages?.[1]?.content === 'force-400') {
          return send(400, { error: { message: 'invalid temperature: only 1 is allowed for this model' } });
        }
        return send(200, {
          model: 'mock-openai-2026',
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 11, completion_tokens: 3 },
        });
      }
      return send(404, { error: 'not found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn({ port, requests });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

export default async function run() {
  const checks = [];
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    await withMockServer(async ({ port, requests }) => {
      // OpenAI 兼容分支
      setEnv({
        ERESPIN_PROVIDER: 'openai',
        ERESPIN_BASE_URL: `http://127.0.0.1:${port}/v1`,
        ERESPIN_API_KEY: 'test-openai-key',
        ERESPIN_MODEL: 'mock-openai',
        ERESPIN_TEMPERATURE: '0.2',
        ERESPIN_TIMEOUT_MS: '5000',
      });
      const oa = await chat({ system: 'SYS', user: 'USR' });
      assert(oa.content === '{"ok":true}', `OpenAI 兼容响应解析错误：${oa.content}`);
      assert(oa.record.provider === 'openai' && oa.record.model === 'mock-openai', 'OpenAI 兼容记录字段错误');
      assert(oa.record.version === 'mock-openai-2026' && oa.record.simulated === false, 'OpenAI 兼容 version/simulated 记录错误');
      assert(oa.record.temperature === 0.2, `temperature 应为 0.2，实际 ${oa.record.temperature}`);
      assert(oa.record.usage?.prompt_tokens === 11 && oa.record.usage?.completion_tokens === 3, 'OpenAI 兼容 usage 未原样保留');
      const oaReq = requests[requests.length - 1];
      assert(oaReq.url === '/v1/chat/completions', `OpenAI 兼容请求路径错误：${oaReq.url}`);
      assert(oaReq.headers.authorization === 'Bearer test-openai-key', 'OpenAI 兼容缺少 Bearer 鉴权头');
      assert(oaReq.body.model === 'mock-openai' && oaReq.body.temperature === 0.2, 'OpenAI 兼容请求体 model/temperature 错误');
      assert(oaReq.body.messages.length === 2 && oaReq.body.messages[0].role === 'system' && oaReq.body.messages[0].content === 'SYS'
        && oaReq.body.messages[1].role === 'user' && oaReq.body.messages[1].content === 'USR', 'OpenAI 兼容 messages 组装错误');
      checks.push('OpenAI 兼容分支：路径 /chat/completions、Bearer 头、messages/temperature 与响应/usage 解析正确（本机 mock）');

      // 只保留 OpenAI 兼容协议：未支持的 provider 应直接报错且不发请求
      const before = requests.length;
      setEnv({
        ERESPIN_PROVIDER: 'unknown-provider',
        ERESPIN_BASE_URL: `http://127.0.0.1:${port}`,
        ERESPIN_API_KEY: 'unused',
        ERESPIN_MODEL: 'unused',
        ERESPIN_TIMEOUT_MS: '5000',
      });
      let unsupported = '';
      try {
        await chat({ system: 'SYS', user: 'USR' });
      } catch (err) {
        unsupported = String(err?.message ?? err);
      }
      assert(unsupported.includes('不支持的 ERESPIN_PROVIDER: unknown-provider'), `未知 provider 应直接报错，实际：${unsupported}`);
      assert(requests.length === before, '未知 provider 不应向服务端发请求');
      checks.push('仅保留 OpenAI 兼容协议：未支持的 provider 直接报错且不发请求');

      // HTTP 错误透传：Kimi 的温度报错场景（恢复 OpenAI 兼容配置）
      setEnv({
        ERESPIN_PROVIDER: 'openai',
        ERESPIN_BASE_URL: `http://127.0.0.1:${port}/v1`,
        ERESPIN_API_KEY: 'test-openai-key',
        ERESPIN_MODEL: 'mock-openai',
        ERESPIN_TIMEOUT_MS: '5000',
      });
      let errorText = '';
      try {
        await chat({ system: 'SYS', user: 'force-400' });
      } catch (err) {
        errorText = String(err?.message ?? err);
      }
      assert(errorText.includes('HTTP 400') && errorText.includes('invalid temperature'), `HTTP 400 错误应带状态码与服务端信息透出，实际：${errorText}`);
      checks.push('模型 HTTP 错误（如 Kimi 的 invalid temperature 400）带状态码与响应体摘要透出');
    });

    // 档案：别名与显式封装兼容
    const profiles = loadProfiles();
    assert(canonicalDeviceName(profiles, 'ME6211C33M5G-N') === 'ME6211C33M5G', 'ME6211C33M5G-N 应归一到 ME6211C33M5G');
    assert(deviceProfile(profiles, 'ME6211C33M5G-N')?.supplierPart === 'C82942', '别名器件应能取到 LCSC 料号 C82942');
    const rt = deviceProfile(profiles, 'RT9080-33GJ5');
    const me = deviceProfile(profiles, 'ME6211C33M5G');
    assert(rt?.package === 'TSOT-23-5' && rt?.supplierPart === 'C841192', 'RT9080-33GJ5 档案字段错误');
    assert(packagesCompatible(rt, me), 'TSOT-23-5 与 SOT-23-5 应通过 altPackages 判定为共焊盘兼容');
    assert(!packagesCompatible(me, deviceProfile(profiles, 'XC6206P332MR')), 'SOT-23-5 与 SOT-23-3L 不得判为兼容');
    const sig = mapSignals('RT9080-33GJ5', 'ME6211C33M5G', profiles);
    assert(sig.unmapped.length === 0 && sig.remapCount === 0 && sig.mapping.length === 5, 'RT9080 → ME6211 应为 5 个信号同焊盘号映射');
    assert(profiles.compatibleSubstitutions.some((s) => s.from === 'RT9080-33GJ5' && s.to === 'ME6211C33M5G'), 'RT9080-33GJ5 → ME6211C33M5G 替代关系未登记');
    checks.push('器件档案：订货后缀别名归一、TSOT-23-5/SOT-23-5 显式共焊盘兼容、RT9080→ME6211 同引脚映射，封装不同仍拒绝');
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
  return { name: '案例 7 · 模型协议（OpenAI 兼容）mock 与器件档案别名/封装兼容', checks };
}
