#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { validateReport } from './report-contract.mjs';

const paths = process.argv.slice(2);
if (!paths.length) { process.stderr.write('用法：node tools/validate-report.mjs <报告.json> [...]\n'); process.exit(2); }
for (const path of paths) {
  try {
    const result = validateReport(JSON.parse(readFileSync(path, 'utf8')));
    process.stdout.write(`${path} ${result.valid ? 'PASS' : result.errors.join('；')}\n`);
    if (!result.valid) process.exitCode = 1;
  } catch (err) { process.stderr.write(`${path} ${err.message}\n`); process.exitCode = 1; }
}
