#!/usr/bin/env node
/**
 * 证据文件完整性校验：docs/evidence 下已提交的原始输出是否与 SHA256SUMS 一致。
 * 用法：node tools/evidence-hash.mjs --write  重新生成清单
 *       node tools/evidence-hash.mjs --verify 校验清单（默认）
 * 说明：哈希只能证明证据文件未被改动，不能证明报告内容来自哪个提交或是否真实复现。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const evidence = join(root, 'docs', 'evidence');
const sumsPath = join(evidence, 'SHA256SUMS');

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (name === 'SHA256SUMS') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const lines = walk(evidence)
  .sort()
  .map((f) => `${sha(f)}  ${relative(root, f).split(sep).join('/')}`);

if (process.argv.includes('--write')) {
  writeFileSync(sumsPath, `${lines.join('\n')}\n`, 'utf8');
  process.stdout.write(`已写入 ${relative(root, sumsPath)}（${lines.length} 个文件）\n`);
} else {
  if (!existsSync(sumsPath)) {
    process.stderr.write('缺少 docs/evidence/SHA256SUMS，请先运行 npm run evidence:update\n');
    process.exit(1);
  }
  const expected = readFileSync(sumsPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  const actual = new Set(lines);
  const problems = [];
  for (const line of expected) {
    if (!actual.has(line)) {
      const file = line.split(/\s+/)[1];
      const full = join(root, file);
      problems.push(!existsSync(full) ? `缺失：${file}` : `哈希不一致：${file}`);
    }
  }
  const expectedSet = new Set(expected);
  for (const line of lines) {
    if (!expectedSet.has(line)) problems.push(`未登记在 SHA256SUMS：${line.split(/\s+/)[1]}`);
  }
  if (problems.length) {
    for (const p of problems) process.stderr.write(`${p}\n`);
    process.exit(1);
  }
  process.stdout.write(`证据校验通过：${expected.length} 个文件与 SHA256SUMS 一致\n`);
}
