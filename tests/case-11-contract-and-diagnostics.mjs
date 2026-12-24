import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { assert, ROOT, BASELINE } from './harness.mjs';
import { validateReport } from '../tools/report-contract.mjs';
import { resultDiagnostics } from '../src/diagnostics.mjs';
import { checkFinalOutput } from '../src/eda/final-checks.mjs';

export default async function run() {
  const report = JSON.parse(readFileSync(join(ROOT, 'docs/evidence/review-music-live/report.json'), 'utf8'));
  assert(validateReport(report).valid, '真实报告须符合报告契约');
  const broken = structuredClone(report);
  delete broken.completion.status;
  assert(!validateReport(broken).valid, '缺少完成状态须被识别');
  assert(resultDiagnostics({ passed: false, stage: 'rollback', reasons: ['网表变化'] })[0].code === 'VERIFICATION_FAILED', '回滚诊断');
  const cli = spawnSync(process.execPath, [join(ROOT, 'src/cli.mjs'), 'apply', BASELINE, '测试', '--plan-file', join(ROOT, 'no-such-plan.json'), '--json-errors'], { encoding: 'utf8' });
  assert(cli.status === 1 && JSON.parse(cli.stderr.trim()).code === 'FILE_NOT_FOUND', '缺失文件应返回结构化诊断');
  const old = process.env.ERESPIN_OFFLINE;
  try {
    process.env.ERESPIN_OFFLINE = '1';
    const final = checkFinalOutput({ root: BASELINE, editorCheck: false });
    assert(final.passed && !final.complete && final.formats.every((x) => x.skipped), '离线最终复验须明确未完成');
  } finally { if (old === undefined) delete process.env.ERESPIN_OFFLINE; else process.env.ERESPIN_OFFLINE = old; }
  return { name: '案例 11 · 报告契约、诊断与最终复验', checks: ['真实报告符合契约，缺项被拒', 'CLI 缺失文件返回结构化诊断', '离线最终复验标记未完整执行'] };
}
