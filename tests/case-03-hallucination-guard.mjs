import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { assert, BASELINE, SCENARIOS, OUT, hashDir, sameDir } from './harness.mjs';
import { runReSpin } from '../src/agent.mjs';

export default async function run() {
  const checks = [];
  const before = hashDir(BASELINE);

  const hallucinated = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case03-hallucination'),
    request: '换成 AI9000_SUPER_MCU',
    planFile: join(SCENARIOS, 'plan-hallucination.json'),
  });
  assert(!hallucinated.passed, '虚构型号的计划不得通过');
  assert(hallucinated.stage === 'adjudicate', `应在确定性裁决层被拒绝，实际 ${hallucinated.stage}`);
  assert(hallucinated.reasons.some((r) => r.includes('不在离线器件档案')), `拒绝理由应指向器件档案：${hallucinated.reasons}`);
  assert(!existsSync(join(OUT, 'case03-hallucination')), '被拒绝的计划不得产生任何输出工程');
  checks.push('模型幻觉（虚构器件）在裁决层被拦截，零写入');

  const lockedOut = join(OUT, 'case03-locked-rollback');
  const locked = await runReSpin({
    projectDir: BASELINE,
    outDir: lockedOut,
    request: '把主控 U1 换成 STM32F103C8T6',
    planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
    lockedDesignators: ['U1'],
  });
  assert(!locked.passed, '改动被用户显式锁定的器件时不得通过');
  assert(locked.stage === 'rollback' && locked.transaction?.rolledBack === true, `应触发事务回滚，实际 ${locked.stage}`);
  assert(locked.report.verification, '回滚前仍应保留复验证据');
  assert(!locked.report.verification.lockCheck.passed, '复验必须记录锁定违规');
  assert(!existsSync(lockedOut), '回滚后不得留下输出目录');
  checks.push('复验不通过 → 事务回滚，完整保留失败证据');

  assert(sameDir(before, hashDir(BASELINE)), '两种失败路径下原始工程都必须字节级不变');
  checks.push('原工程字节级不变（对比全部文件 SHA-256）');
  return { name: '案例 3 · 幻觉拦截与事务回滚', checks };
}
