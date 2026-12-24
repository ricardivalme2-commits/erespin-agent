#!/usr/bin/env node
// 同一工程与诉求的模型对照。配置中只填写环境变量名称。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const [configFile, project, request, output] = process.argv.slice(2);
if (!configFile || !project || !request || !output) {
  process.stderr.write('用法：node tools/compare-models.mjs <模型配置.json> <工程目录> <诉求> <新输出目录>\n');
  process.exit(1);
}
const models = JSON.parse(readFileSync(resolve(configFile), 'utf8'));
if (!Array.isArray(models) || !models.length) throw new Error('模型配置必须是非空数组');
const out = resolve(output);
if (existsSync(out)) throw new Error('输出目录已存在，请选择新目录');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(out, { recursive: true });
const results = [];
for (const [index, m] of models.entries()) {
  if (!m.model || !m.baseURL || !m.keyEnv || !process.env[m.keyEnv]) {
    results.push({ model: m.model ?? null, status: 'skipped', reason: '缺少模型配置或对应环境变量' });
    continue;
  }
  const name = `model-${index + 1}`;
  const reportPath = join(out, `${name}.json`);
  const started = Date.now();
  const proc = spawnSync(process.execPath, [join(root, 'src/cli.mjs'), 'apply', resolve(project), request,
    '--out', join(out, `${name}-project`), '--report', reportPath], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, ERESPIN_PROVIDER: 'openai', ERESPIN_BASE_URL: m.baseURL,
      ERESPIN_MODEL: m.model, ERESPIN_API_KEY: process.env[m.keyEnv], ERESPIN_TEMPERATURE: String(m.temperature ?? 0) },
  });
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  results.push({ model: m.model, provider: m.name ?? null, status: proc.status === 0 && report?.passed ? 'scope-passed' : 'failed',
    elapsedMs: Date.now() - started, llm: report?.llm ?? null, completion: report?.completion ?? null });
}
writeFileSync(join(out, 'comparison.json'), JSON.stringify({ project: resolve(project), request, results }, null, 2));
process.stdout.write(`对照结果：${join(out, 'comparison.json')}\n`);
if (results.some((r) => r.status !== 'scope-passed')) process.exitCode = 1;
