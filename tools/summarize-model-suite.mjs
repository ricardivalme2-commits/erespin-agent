#!/usr/bin/env node
// 将本机测试汇总转换为可提交的记录，省略本机路径和厂商错误正文。
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  process.stderr.write('用法：node tools/summarize-model-suite.mjs <suite-results.json> <输出 JSON>\n');
  process.exit(2);
}
const suite = JSON.parse(readFileSync(input, 'utf8'));
if (!suite.source?.inputSha256 || !suite.scope) throw new Error('缺少运行时指纹，请用新版测试工具重新运行');
const results = suite.results.map(({ model, provider, status, summary, runs, reason }) => ({
  model, provider, status, ...(summary ? { summary } : {}), ...(reason ? { reason } : {}),
  ...(runs ? { runs: runs.map(({ case: id, run, passed, reason, failure, stage, exitCode, elapsedMs, usage, modelVersion, actual, refusal, lockCodes, committed }) => ({
    case: id, run, passed, reason, failure: failure ?? null, stage, exitCode, elapsedMs, usage, modelVersion, actual, refusal, lockCodes, committed,
  })) } : {}),
}));
writeFileSync(output, JSON.stringify({ schema: 'erespin-model-suite-summary/1', generatedAt: new Date().toISOString(),
  source: suite.source,
  scope: suite.scope, repeat: suite.repeat, results }, null, 2) + '\n');
