#!/usr/bin/env node
// 将本机测试汇总转换为可提交的记录，省略本机路径和厂商错误正文。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  process.stderr.write('用法：node tools/summarize-model-suite.mjs <suite-results.json> <输出 JSON>\n');
  process.exit(2);
}
const suite = JSON.parse(readFileSync(input, 'utf8'));
const hash = createHash('sha256');
function include(path) {
  const entries = readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const entry of entries) {
    const file = join(path, entry.name);
    if (entry.isDirectory()) include(file);
    else if (entry.isFile()) hash.update(relative(process.cwd(), resolve(file)).split(sep).join('/')).update('\0').update(readFileSync(file)).update('\0');
  }
}
for (const dir of ['src', 'schemas', 'profiles', 'fixtures/baseline']) include(dir);
for (const file of ['tools/run-model-suite.mjs', 'tools/model-suite-lib.mjs', 'tools/run-model-case.mjs', 'docs/model-suite.json', 'docs/model-comparison.example.json']) {
  hash.update(file).update('\0').update(readFileSync(file)).update('\0');
}
let revision = null;
try { revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* 无 Git 元数据 */ }
const results = suite.results.map(({ model, provider, status, summary, runs, reason }) => ({
  model, provider, status, ...(summary ? { summary } : {}), ...(reason ? { reason } : {}),
  ...(runs ? { runs: runs.map(({ case: id, run, passed, reason, failure, stage, exitCode, elapsedMs, usage, modelVersion }) => ({
    case: id, run, passed, reason, failure: failure ?? null, stage, exitCode, elapsedMs, usage, modelVersion,
  })) } : {}),
}));
writeFileSync(output, JSON.stringify({ schema: 'erespin-model-suite-summary/1', generatedAt: new Date().toISOString(),
  source: { baseRevision: revision, inputSha256: hash.digest('hex'), fingerprintScope: 'src, schemas, profiles, fixtures/baseline, suite and runner configuration' },
  scope: 'metadata-only; EDA offline', repeat: suite.repeat, results }, null, 2) + '\n');
