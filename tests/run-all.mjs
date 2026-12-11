import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import case1 from './case-01-parse-and-cli.mjs';
import case2 from './case-02-mcu-swap.mjs';
import case3 from './case-03-hallucination-guard.mjs';
import case4 from './case-04-pin-remap-and-model.mjs';
import case5 from './case-05-real-world-compat.mjs';

// 案例 5 需要外部真实工程（ERESPIN_REAL_PROJECT），默认套件保持零配置可跑；
// 设置该环境变量后自动纳入，便于在有真实工程的机器上复验格式兼容性。
const cases = [case1, case2, case3, case4];
if (process.env.ERESPIN_REAL_PROJECT) cases.push(case5);

export async function runCases(which = 'all') {
  const selected = which === 'all' ? cases : cases.filter((_, i) => String(i + 1) === String(which));
  if (!selected.length) {
    process.stdout.write(`没有编号为 ${which} 的案例（可选 1-4 或 all）\n`);
    return false;
  }
  let allPassed = true;
  process.stdout.write('ReSpin Agent 测试案例 · #嘉立创EDA AI生态热身赛\n\n');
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
