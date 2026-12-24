import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import case1 from './case-01-parse-and-cli.mjs';
import case2 from './case-02-mcu-swap.mjs';
import case3 from './case-03-hallucination-guard.mjs';
import case4 from './case-04-pin-remap-and-model.mjs';
import case5 from './case-05-electrical.mjs';
import case6 from './case-06-real-format-and-rebind.mjs';
import case7 from './case-07-protocol-and-profiles.mjs';
import case8 from './case-08-post-stages.mjs';
import case9 from './case-09-export.mjs';
import case10 from './case-10-completion-and-output.mjs';
import case11 from './case-11-contract-and-diagnostics.mjs';
import case12 from './case-12-model-suite.mjs';

const cases = [case1, case2, case3, case4, case5, case6, case7, case8, case9, case10, case11, case12];

export async function runCases(which = 'all') {
  const selected = which === 'all' ? cases : cases.filter((_, i) => String(i + 1) === String(which));
  if (!selected.length) {
    process.stdout.write(`没有编号为 ${which} 的案例（可选 1-12 或 all）\n`);
    return false;
  }
  let allPassed = true;
  process.stdout.write('ReSpin 测试案例\n\n');
  for (const fn of selected) {
    try {
      const r = await fn();
      process.stdout.write(`PASS  ${r.name}\n`);
      for (const c of r.checks) process.stdout.write(`      - ${c}\n`);
    } catch (err) {
      allPassed = false;
      process.stdout.write(`FAIL  ${fn.name}\n      - ${err.message}\n`);
      if (process.env.ERESPIN_DEBUG) process.stderr.write(`${err.stack}\n`);
    }
    process.stdout.write('\n');
  }
  process.stdout.write(`${allPassed ? '全部通过' : '存在失败案例'}：${selected.length} 个案例\n`);
  return allPassed;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const ok = await runCases(process.argv[2] ?? 'all');
  if (!ok) process.exitCode = 1;
}
