import { join } from 'node:path';
import { assert, BASELINE, ROOT } from './harness.mjs';
import { loadProject } from '../src/core/records.mjs';
import { buildGraph, projectSummary } from '../src/core/graph.mjs';
import { formatValidate, doctor, cliVersion } from '../src/eda/cli.mjs';
import { validateChangePlan } from '../src/llm/schema.mjs';

export default async function run() {
  const checks = [];
  const files = loadProject(BASELINE);
  assert(files.size === 2, '基线工程应包含原理图与 PCB 两份记录流');
  const graph = buildGraph(files);
  const summary = projectSummary(graph);
  assert(summary.componentCount === 6, `语义图应识别 6 个器件实例，实际 ${summary.componentCount}`);
  assert(summary.netNames.includes('3V3') && summary.netNames.includes('USART1_TX'), '应识别出 3V3 / USART1_TX 网络');
  checks.push(`解析 ${graph.recordCount} 条记录、${summary.componentCount} 个器件、${summary.netNames.length} 个网络`);

  for (const [rel] of files) {
    const v = formatValidate(join(BASELINE, rel));
    if (v.unavailable && process.env.ERESPIN_OFFLINE === '1') {
      checks.push(`官方校验 SKIPPED（当前环境无 lceda-pro CLI，CI 离线模式）：${rel}`);
      continue;
    }
    assert(v.ok, `${rel} 未通过官方 format validate：${JSON.stringify(v.problems.filter((p) => p.severity === 'error'))}`);
    checks.push(`官方校验通过：${rel}（${v.errorCount} error / ${v.infoCount} info）`);
  }

  const forbidden = JSON.parse((await import('node:fs')).readFileSync(join(ROOT, 'fixtures/scenarios/plan-forbidden.json'), 'utf8'));
  const check = validateChangePlan(forbidden, graph);
  assert(!check.valid, '含 regenerateProject 的计划必须被拒绝');
  assert(check.errors.some((e) => e.includes('整板重新生成')), '拒绝理由应明确指出禁止整板重新生成');
  checks.push('Schema 层拦截「整板重新生成」指令');

  const d = doctor();
  checks.push(`EDA CLI ${cliVersion() ?? 'unknown'}；编辑器端点 ${d.ok ? '已连接' : '未连接（format validate 不依赖编辑器）'}`);
  return { name: '案例 1 · 工程解析 + 官方格式校验 + 越权指令拦截', checks };
}
