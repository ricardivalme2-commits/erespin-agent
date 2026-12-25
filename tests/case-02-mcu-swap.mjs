import { join } from 'node:path';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { assert, BASELINE, SCENARIOS, OUT, hashDir, sameDir } from './harness.mjs';
import { runReSpin } from '../src/agent.mjs';
import { loadProject } from '../src/core/records.mjs';
import { buildGraph, displayDevice } from '../src/core/graph.mjs';

export default async function run() {
  const checks = [];
  const before = hashDir(BASELINE);
  const outDir = join(OUT, 'case02-respin');
  const result = await runReSpin({
    projectDir: BASELINE,
    outDir,
    request: '把主控 U1 换成 STM32F103C8T6',
    planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
  });
  assert(result.passed, `改版应通过闭环复验：${JSON.stringify(result.reasons)} / ${JSON.stringify(result.transaction)}`);
  assert(result.stage === 'apply', `应完成写入，实际阶段 ${result.stage}`);
  checks.push('完整流程通过：模型提议 → 裁决 → 写入 → 复验');

  const v = result.report.verification;
  assert(v.cliValidation.length === 2 && v.cliValidation.every((x) => x.ok || x.skipped), '改版后两份记录流均须通过官方 format validate（离线 CI 模式可显式跳过）');
  assert(v.lockCheck.passed, `约束锁定断言失败：${JSON.stringify(v.lockCheck.violations)}`);
  assert(v.lockCheck.changedLines.length > 0, '应产生记录级改动');
  assert(v.lockCheck.changedLines.length === result.report.changeCount, '每一处字节改动都必须登记在 ECO 清单中');
  assert(v.netlistCheck.passed, '网络名集合不得变化');
  assert(v.bomCheck.passed, 'BOM 型号与立创编号须与目标档案一致');
  checks.push(`官方校验通过 ${v.cliValidation.filter((x) => x.ok).length} 份，跳过 ${v.cliValidation.filter((x) => x.skipped).length} 份；授权改动 ${v.lockCheck.changedLines.length} 行`);

  const geo = v.semanticDiff.changes.filter((c) => c.kind === 'geometry-changed');
  assert(geo.length === 0, `禁止重新布局，检测到 ${geo.length} 处坐标/角度变化`);
  checks.push('器件位置 / 板框 / 布线几何零改动');

  const afterFiles = loadProject(outDir);
  const afterGraph = buildGraph(afterFiles);
  const u1 = [...afterGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
  assert(u1 && u1.deviceName === 'STM32F103C8T6', `U1 型号未更新：${u1?.deviceName}`);
  assert(u1.supplierPart === 'C8734', `U1 立创编号未联动：${u1?.supplierPart}`);
  const u1Pcb = [...afterGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'pcb');
  assert(u1Pcb && displayDevice(u1Pcb.deviceName) === 'STM32F103C8T6', `PCB 侧 U1 器件名未联动：${u1Pcb?.deviceName}`);
  assert(u1Pcb.supplierPart === 'C8734' && u1Pcb.value === 'STM32F103C8T6', `PCB 侧 U1 料号/值未联动：${u1Pcb?.supplierPart} / ${u1Pcb?.value}`);
  assert(v.padRemapCheck?.passed === true && v.netlistCheck?.padNetCheck?.passed === true, '焊盘重映射落实检查与完整焊盘网络映射检查必须通过');
  checks.push('原理图器件型号 + 立创编号 + PCB 属性三端联动（测试同时断言原理图与 PCB 两端）');

  const pcbName = afterFiles.get('pcb/Board1.epcb2').records.find(r =>
    r.shell.type === 'ATTR' && r.payload.parentId === u1Pcb.id && r.payload.key === 'DeviceName');
  assert(pcbName?.payload.value === 'STM32F103C8T6' && result.report.changeCount === 9, 'PCB 独立 DeviceName 属性必须同步');
  const nameAttr = afterFiles.get('sch/Main/P1.esch2').records.find((r) => r.shell.type === 'ATTR'
    && r.payload.parentId === '0000000000000001' && r.payload.key === 'Name');
  assert(nameAttr && nameAttr.payload.value === '={Value}', 'Name 属性公式 ={Value} 必须保留，不得被改成硬编码型号');
  checks.push('回归：Name 公式 ={Value} 未被覆写');

  const residual = v.residualReferenceCheck;
  assert(residual && residual.blocking === false && residual.items.some((i) => i.designator === 'U1' && i.field === 'partId')
    && residual.items.some((i) => i.designator === 'U1' && i.field === 'symbol')
    && residual.items.some((i) => i.designator === 'U1' && i.field === 'device'),
  'ECO 报告应列出残留的旧器件库引用（partId / Symbol / Device，含 UUID 形式）');
  checks.push(`已知限制已暴露：残留旧器件库引用 ${residual.items.length} 项（partId / Symbol / Device），不阻断但需在编辑器中重绑目标器件库`);

  assert(result.report.scope === 'metadata-only' && result.report.libraryRebindRequired === true && result.markdown.includes('非完整换型完成'), '报告必须明确范围为记录级元数据改版、需人工重绑，不得表述为完整换型完成');
  assert(v.bomCheck.items.every((i) => i.sch.ok && i.pcb.ok && i.pcb.manufacturerPartPresent === false), 'PCB 端未提供厂商料号时，bomCheck 应标出该字段未参与校验');
  checks.push('口径收紧：scope=metadata-only、libraryRebindRequired=true；BOM 仅校验各端实际存在的字段');

  assert(sameDir(before, hashDir(BASELINE)), '原始基线工程不得被修改');
  assert(existsSync(join(outDir, 'baseline.eprj3')), '输出目录应是完整可打开的 .eprj3 工程');
  checks.push('原工程字节级不变，输出为独立完整工程');

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'case02-report.json'), JSON.stringify(result.report, null, 2), 'utf8');
  writeFileSync(join(OUT, 'case02-ECO.md'), result.markdown, 'utf8');
  checks.push('ECO 报告已输出：out/case02-report.json / out/case02-ECO.md');
  return { name: '案例 2 · Pin-to-Pin 换主控的精准增量改版', checks };
}
