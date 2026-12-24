#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { evaluateCase, summarizeRuns, totalUsage, classifyRunFailure } from './model-suite-lib.mjs';

const [configPath, suitePath, output, repeatArg = '1'] = process.argv.slice(2);
const repeat = Number(repeatArg);
if (!configPath || !suitePath || !output || !Number.isInteger(repeat) || repeat < 1 || repeat > 20) {
  process.stderr.write('用法：node tools/run-model-suite.mjs <模型配置> <测试集> <新输出目录> [重复次数 1-20]\n');
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const models = JSON.parse(readFileSync(resolve(configPath), 'utf8'));
const suite = JSON.parse(readFileSync(resolve(suitePath), 'utf8'));
const out = resolve(output);
if (!Array.isArray(models) || !models.length || !Array.isArray(suite.cases) || !suite.cases.length || !suite.project) throw new Error('配置或测试集格式错误');
if (existsSync(out)) throw new Error(`输出目录已存在：${out}`);
mkdirSync(out, { recursive: true });
const results = [];
for (const [mi, model] of models.entries()) {
  if (!model.model || !model.baseURL || !model.keyEnv || !process.env[model.keyEnv]) {
    results.push({ model: model.model ?? null, status: 'skipped', reason: '缺少模型配置或凭据' });
    continue;
  }
  const runs = [];
  const interval = Number(model.minIntervalMs ?? 0);
  if (!Number.isFinite(interval) || interval < 0) throw new Error('minIntervalMs 必须为非负数');
  let lastStarted = 0;
  for (const [ci, test] of suite.cases.entries()) for (let i = 0; i < repeat; i++) {
    const wait = interval - (Date.now() - lastStarted);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const stem = join(out, `model-${mi + 1}-case-${ci + 1}-run-${i + 1}`);
    const reportPath = `${stem}.json`;
    const args = [join(root, 'src/cli.mjs'), 'apply', resolve(root, suite.project), test.request,
      '--out', `${stem}-project`, '--report', reportPath];
    if (test.lock?.length) args.push('--lock', test.lock.join(','));
    const started = Date.now();
    lastStarted = started;
    const child = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      timeout: model.runTimeoutMs ?? 600000, env: { ...process.env, ERESPIN_PROVIDER: 'openai',
        ERESPIN_BASE_URL: model.baseURL, ERESPIN_MODEL: model.model, ERESPIN_API_KEY: process.env[model.keyEnv],
        ERESPIN_TEMPERATURE: String(model.temperature ?? 0) } });
    let cli = null, report = null;
    try { cli = JSON.parse(child.stdout); } catch { /* 进程未返回完整 JSON */ }
    try { if (existsSync(reportPath)) report = JSON.parse(readFileSync(reportPath, 'utf8')); } catch { /* 报告不可解析 */ }
    const verdict = evaluateCase(test.expect, cli, report, child.status);
    runs.push({ case: test.id, run: i + 1, ...verdict, failure: classifyRunFailure(verdict, cli, report), stage: cli?.stage ?? null, exitCode: child.status,
      elapsedMs: Date.now() - started, usage: totalUsage(report?.llm), modelVersion: report?.llm?.version ?? null,
      report: existsSync(reportPath) ? reportPath : null });
  }
  results.push({ model: model.model, provider: model.name ?? null, status: runs.every((r) => r.passed) ? 'passed' : 'failed', summary: summarizeRuns(runs), runs });
}
writeFileSync(join(out, 'suite-results.json'), JSON.stringify({ suite: resolve(suitePath), project: suite.project, repeat, results }, null, 2));
process.stdout.write(`结果：${join(out, 'suite-results.json')}\n`);
if (results.some((r) => r.status !== 'passed')) process.exitCode = 1;
