import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, BASELINE, OUT, SCENARIOS } from './harness.mjs';
import { withTransaction } from '../src/core/transaction.mjs';
import { runReSpin } from '../src/agent.mjs';

export default async function run() {
  mkdirSync(OUT, { recursive: true });
  const target = join(OUT, 'existing-output');
  mkdirSync(target);
  const marker = join(target, 'keep.txt');
  writeFileSync(marker, 'original');
  let called = false;
  const work = async () => { called = true; return {}; };
  const refused = await withTransaction(BASELINE, target, work);
  assert(refused.rolledBack && !called && readFileSync(marker, 'utf8') === 'original', '默认拒绝覆盖并保留原目录');
  const replaced = await withTransaction(BASELINE, target, work, { replaceOutput: true });
  assert(replaced.committed && existsSync(replaced.backupDir), '显式替换应保留备份');
  assert(readFileSync(join(replaced.backupDir, 'keep.txt'), 'utf8') === 'original', '备份内容保持不变');

  const previous = process.env.ERESPIN_OFFLINE;
  try {
    process.env.ERESPIN_OFFLINE = '1';
    const result = await runReSpin({ projectDir: BASELINE, outDir: join(OUT, 'strict-output'),
      planFile: join(SCENARIOS, 'plan-mcu-swap.json'), requireEdaChecks: true });
    assert(!result.passed && result.report.completion.scopePassed, '严格模式应拒绝将元数据通过视为完整检查通过');
    assert(!result.report.completion.edaChecksComplete && !result.report.completion.formatComplete, '跳过检查不得标记为完成');
    assert(result.report.verification.cliValidation.every((v) => v.skipped), '离线格式校验必须标记 SKIPPED');
  } finally {
    if (previous === undefined) delete process.env.ERESPIN_OFFLINE;
    else process.env.ERESPIN_OFFLINE = previous;
  }
  return { name: '案例 10 · 输出保护与复验完成状态', checks: ['默认拒绝覆盖，显式替换保留备份', '离线严格模式返回失败并保留可检查的输出'] };
}
