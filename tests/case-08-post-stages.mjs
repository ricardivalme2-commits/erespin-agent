import { assert } from './harness.mjs';
import { triageDrcItem, summarizeDrcTriage, runAutorouteStage, runSwapFootprintStage, runImportChangesFixStage } from '../src/eda/stage-tools.mjs';

/** 案例 8：提交后可选阶段（自动布线 / 换封装 / 修复存量 / DRC 分诊）的离线逻辑与安全门控。 */
export default async function run() {
  const checks = [];

  // 1) DRC 存量分诊：明确区分可自动/需人工，不把 Clearance 等布局问题伪装成可自动修复。
  const items = [
    { domain: 'sch', type: 'warn', rule: 'ATTRMATCHCODE', page: 'sch/P1.esch2', signature: 'a' },
    { domain: 'pcb', type: 'Netlist Error', rule: 'Import Changes', page: 'pcb/PCB1.epcb2', signature: 'b' },
    { domain: 'pcb', type: 'Clearance Error', rule: 'Copper_copperRegion', page: 'pcb/PCB1.epcb2', signature: 'c' },
    { domain: 'pcb', type: 'Connection Error', rule: 'Common', page: 'pcb/PCB1.epcb2', signature: 'd' },
    { domain: 'pcb', type: 'Differential Pair Error', rule: 'Common', page: 'pcb/PCB1.epcb2', signature: 'e' },
    { domain: 'sch', type: 'invoke-error', rule: '', page: 'sch/P9.esch2', signature: 'f' },
  ];
  assert(triageDrcItem(items[0]).category === 'auto-with-rebind' && triageDrcItem(items[0]).autoFixable === true, 'ATTRMATCHCODE 应归为随重绑消除');
  assert(triageDrcItem(items[1]).category === 'netlist-sync' && /importChanges/.test(triageDrcItem(items[1]).action), 'Import Changes 应归为网表同步类');
  for (const it of items.slice(2, 5)) {
    const t = triageDrcItem(it);
    assert(t.category === 'manual-layout' && t.autoFixable === false, `${it.type} 必须归为需人工处理，不能标可自动修复`);
  }
  const tri = summarizeDrcTriage(items);
  assert(tri.total === 5, `invoke-error 不应计入分诊总数，实际 ${tri.total}`);
  assert(tri.autoFixable === 2 && tri.manualRequired === 3, `分诊计数错误：auto=${tri.autoFixable} manual=${tri.manualRequired}`);
  assert(Object.values(tri.groups).reduce((n, g) => n + g.count, 0) === 5, '分诊分组计数之和应为 5');
  checks.push('DRC 存量分诊：ATTRMATCHCODE→随重绑、Import Changes→网表同步、Clearance/Connection/差分对→需人工，invoke-error 不计入');

  // 2) 换封装：未启用 --editor-check 时拒绝盲切（不启动编辑器）。
  const savedOffline = process.env.ERESPIN_OFFLINE;
  delete process.env.ERESPIN_OFFLINE;
  try {
    const swap = runSwapFootprintStage({ outputDir: '', replacements: [], beforeGraph: null, editorCheck: false });
    assert(swap.requested === true && swap.ran === false && swap.status === 'skipped' && swap.passed === false, '未启用 DRC 门控的换封装应直接跳过');
    assert(/editor-check/.test(swap.reason), '换封装跳过原因应说明需要 --editor-check');
    checks.push('换封装：必须经 --editor-check 的 DRC 增量门控，未启用时拒绝盲切且不调用编辑器');
    // 修复存量同理：未启用 --editor-check 时拒绝执行 importChanges，不能未经 DRC 门控保留改动；且跳过必须 passed=false（不能算通过）
    const fix = runImportChangesFixStage({ outputDir: '', beforeGraph: null, editorCheck: false });
    assert(fix.requested === true && fix.ran === false && fix.status === 'skipped' && fix.passed === false, `未启用 DRC 门控的修复存量应直接跳过且 passed=false：${JSON.stringify(fix)}`);
    assert(/editor-check/.test(fix.reason), '修复存量跳过原因应说明需要 --editor-check');
    checks.push('修复存量：必须经 --editor-check 的 DRC 增量门控，未启用时拒绝执行且 passed=false（不再报 passed=true）');
  } finally {
    if (savedOffline === undefined) delete process.env.ERESPIN_OFFLINE;
    else process.env.ERESPIN_OFFLINE = savedOffline;
  }

  // 3) 自动布线与修复存量：离线模式下明确 SKIPPED，不伪造结果、不启动编辑器。
  const prevOffline = process.env.ERESPIN_OFFLINE;
  process.env.ERESPIN_OFFLINE = '1';
  try {
    const route = runAutorouteStage({ outputDir: '', option: '3V3,GND', editorCheck: true });
    assert(route.status === 'skipped' && route.ran === false && route.passed === false && /离线模式/.test(route.reason), '离线自动布线应明确 SKIPPED');
    assert(route.jobId === undefined, '离线自动布线不应伪造 jobId');
    checks.push('自动布线：离线（ERESPIN_OFFLINE=1）返回 skipped 并说明原因，不伪造作业/布通率');
  } finally {
    if (prevOffline === undefined) delete process.env.ERESPIN_OFFLINE;
    else process.env.ERESPIN_OFFLINE = prevOffline;
  }

  return { name: '案例 8 · 提交后可选阶段（DRC 分诊 / 换封装门控 / 自动布线离线）', checks };
}
