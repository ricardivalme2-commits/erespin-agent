#! /usr/bin/env node
/** 案例 5 · 真实工程格式兼容：用一个非自建的 4 层板工程验证记录流解析的鲁棒性。 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadProject } from '../src/core/records.mjs';
import { buildGraph } from '../src/core/graph.mjs';

const REAL_PROJECT = resolve(process.env.ERESPIN_REAL_PROJECT || '/d/2026-12-09-10-17-28/real-world-check');

export default async function case5() {
  const checks = [];
  assert(existsSync(REAL_PROJECT), `真实工程目录不存在：${REAL_PROJECT}（用 ERESPIN_REAL_PROJECT 指定）`);

  const files = loadProject(REAL_PROJECT);
  assert(files.size >= 15, `应识别 ≥15 份记录流，实际 ${files.size}`);
  checks.push(`识别 ${files.size} 份记录流（含 14 页原理图 + PCB + PANEL）`);

  let total = 0;
  let emptyPayload = 0;
  let unterminatedLast = 0;
  for (const { records } of files.values()) {
    total += records.length;
    emptyPayload += records.filter((r) => r.raw.replace(/\r$/, '').endsWith('|||')).length;
    const last = records[records.length - 1];
    if (last && !last.raw.replace(/\r$/, '').endsWith('|')) unterminatedLast += 1;
  }
  assert(total > 30000, `应解析 >30000 条记录，实际 ${total}`);
  checks.push(`解析 ${total} 条真实记录`);

  assert(emptyPayload > 1000, `应兼容 shell||| 空 payload 记录，实际 ${emptyPayload}`);
  checks.push(`兼容 ${emptyPayload} 条空 payload（shell|||）记录`);

  assert(unterminatedLast >= 1, '应兼容末行无终止符且无末尾 LF 的文件');
  checks.push(`兼容 ${unterminatedLast} 个末行无终止符的文件`);

  const graph = buildGraph(files);
  const allTypes = new Set();
  for (const { records } of files.values()) {
    for (const r of records) allTypes.add(r.shell.type);
  }
  assert(allTypes.size >= 20, `真实工程应含 ≥20 种记录类型，实际 ${allTypes.size}`);
  checks.push(`识别 ${allTypes.size} 种记录类型、${graph.components.size} 个器件、${graph.nets.size} 个网络`);

  return { name: '案例 5 · 真实工程格式兼容', checks };
}

if (process.argv[1] && resolve(process.argv[1]).endsWith('case-05-real-world-compat.mjs')) {
  const r = await case5();
  process.stdout.write(`PASS  ${r.name}\n`);
  for (const c of r.checks) process.stdout.write(`      - ${c}\n`);
}
