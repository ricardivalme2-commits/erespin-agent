import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 可插拔模型接入层：OpenAI Chat Completions 兼容协议（覆盖多数国内外厂商）、
 * Anthropic 原生协议，以及仅用于离线单元自测的录制回放。
 * 所有真实调用都走 fetch。凭据优先取环境变量，其次取仓库根目录的 .env
 * （.env 已在 .gitignore 中），绝不写入提示词、日志、源码或 git 提交。
 */

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
let dotenvCache = null;

/** 零依赖读取 .env；只作为环境变量的补充来源，不修改 process.env。 */
function localEnv() {
  if (dotenvCache) return dotenvCache;
  dotenvCache = {};
  const file = join(PROJECT_ROOT, '.env');
  if (!existsSync(file)) return dotenvCache;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value) dotenvCache[key] = value;
  }
  return dotenvCache;
}

/** 显式环境变量 > .env > 默认值。空字符串视为未配置。 */
function env(key, fallback) {
  const fromProcess = process.env[key];
  if (fromProcess !== undefined && fromProcess !== '') return fromProcess;
  const fromFile = localEnv()[key];
  if (fromFile !== undefined && fromFile !== '') return fromFile;
  return fallback;
}

export function resolveConfig() {
  const apiKey = env('ERESPIN_API_KEY', '');
  return {
    provider: env('ERESPIN_PROVIDER', '').toLowerCase() || (apiKey ? 'openai' : 'replay'),
    baseURL: env('ERESPIN_BASE_URL', 'https://api.openai.com/v1'),
    apiKey,
    model: env('ERESPIN_MODEL', ''),
    timeoutMs: Number(env('ERESPIN_TIMEOUT_MS', '60000')),
    replayFile: env('ERESPIN_REPLAY_FILE', ''),
    temperature: env('ERESPIN_TEMPERATURE', ''),
  };
}

export function describeModel() {
  const c = resolveConfig();
  if (c.provider === 'replay') return { available: Boolean(c.replayFile), simulated: true, provider: 'replay', model: 'recorded-plan', note: '离线回放，仅用于单元自测，不是参赛演示的实际运行结果' };
  return { available: Boolean(c.apiKey && c.model), simulated: false, provider: c.provider, model: c.model, baseURL: c.baseURL };
}

async function postJSON(url, headers, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

function openaiCompat({ system, user, temperature }, c) {
  return postJSON(
    `${c.baseURL.replace(/\/$/, '')}/chat/completions`,
    { authorization: `Bearer ${c.apiKey}` },
    {
      model: c.model,
      temperature,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    c.timeoutMs,
  ).then((data) => ({
    content: data.choices?.[0]?.message?.content ?? '',
    usage: data.usage ?? null,
    version: data.model ?? c.model,
  }));
}

function anthropic({ system, user, temperature }, c) {
  return postJSON(
    `${c.baseURL.replace(/\/$/, '')}/v1/messages`,
    { 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01' },
    {
      model: c.model,
      max_tokens: 2048,
      temperature,
      system,
      messages: [{ role: 'user', content: user }],
    },
    c.timeoutMs,
  ).then((data) => ({
    content: (data.content ?? []).map((p) => p.text ?? '').join(''),
    usage: data.usage ?? null,
    version: data.model ?? c.model,
  }));
}

function replay(c) {
  if (!c.replayFile) throw new Error('未配置模型凭据，且未设置 ERESPIN_REPLAY_FILE；请配置 .env，或用 --plan-file 提供 ChangePlan');
  const data = JSON.parse(readFileSync(c.replayFile, 'utf8'));
  const content = typeof data.content === 'string' ? data.content : JSON.stringify(data.plan ?? data);
  return Promise.resolve({ content, usage: null, version: data.model ?? 'recorded', simulated: true });
}

export async function chat(messages, options = {}) {
  const c = resolveConfig();
  const started = Date.now();
  // 少数模型要求固定 temperature（如 Kimi K2/K3 仅接受 1）。环境变量未设置时
  // 沿用调用方默认值 0，既有厂商行为完全不变；设置后仅覆盖模型请求参数。
  const temperature = c.temperature !== ''
    ? Number(c.temperature)
    : (options.temperature ?? messages.temperature ?? 0);
  const payload = { ...messages, temperature };
  let result;
  if (c.provider === 'replay') result = await replay(c);
  else if (c.provider === 'anthropic') result = await anthropic(payload, c);
  else if (c.provider === 'openai' || c.provider === 'custom') result = await openaiCompat(payload, c);
  else throw new Error(`不支持的 ERESPIN_PROVIDER: ${c.provider}`);
  return {
    content: result.content,
    record: {
      provider: c.provider,
      model: c.model || result.version,
      version: result.version,
      latencyMs: Date.now() - started,
      usage: result.usage,
      simulated: Boolean(result.simulated),
      temperature: options.temperature ?? messages.temperature ?? 0,
    },
  };
}
