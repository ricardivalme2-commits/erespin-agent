import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { assert, BASELINE, ROOT, SCENARIOS, OUT, hashDir, sameDir } from './harness.mjs';
import { runReSpin } from '../src/agent.mjs';
import { loadProject, parseRecordStream, serializeRecordStream, cloneProject } from '../src/core/records.mjs';
import { buildGraph, projectSummary } from '../src/core/graph.mjs';
import { loadProfiles, adjudicate } from '../src/core/pinmap.mjs';
import { applyAdjudicated } from '../src/core/eco.mjs';
import { formatValidate, doctor, cliVersion } from '../src/eda/cli.mjs';
import { checkPadNetMapping, checkResidualReferences } from '../src/eda/verify.mjs';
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

  const forbidden = JSON.parse(readFileSync(join(ROOT, 'fixtures/scenarios/plan-forbidden.json'), 'utf8'));
  const check = validateChangePlan(forbidden, graph);
  assert(!check.valid, '含 regenerateProject 的计划必须被拒绝');
  assert(check.errors.some((e) => e.includes('整板重新生成')), '拒绝理由应明确指出禁止整板重新生成');
  checks.push('Schema 层拦截「整板重新生成」指令');

  // 回归：CRLF 与末行无换行在未改动行上必须保持原始字节
  const crlf = '{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"u1"}|\r\n{"type":"META"}||{}|\r\n';
  const crlfRecords = parseRecordStream(crlf, '<crlf>');
  assert(serializeRecordStream(crlfRecords) === crlf, 'CRLF 记录流序列化后应与原文逐字节一致');
  const noTail = '{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"u1"}|\n{"type":"META"}||{}|';
  const noTailRecords = parseRecordStream(noTail, '<no-tail>');
  assert(serializeRecordStream(noTailRecords, { trailingNewline: false }) === noTail, '末行无换行时不应擅自补换行');
  checks.push('回归：CRLF / 无末行换行的记录流保持原始字节');

  // 回归：空 replacements 视为模型主动放弃，Schema 放行后由裁决层明确拒绝；同一位号重复出现必须报错
  const emptyPlan = validateChangePlan({ intent: '无需改版', replacements: [] }, graph);
  assert(emptyPlan.valid, '空 replacements 应通过 Schema（交由裁决层拒绝），不再当成 Schema 失败');
  const emptyDecision = adjudicate({ intent: '无需改版', replacements: [] }, graph, loadProfiles());
  assert(!emptyDecision.accepted, '空 replacements 应由裁决层以“未提出可执行方案”拒绝');
  const dupPlan = validateChangePlan({
    intent: '重复位号',
    replacements: [
      { designator: 'U1', from: 'CH32V203C8T6', to: 'STM32F103C8T6', reason: 'a' },
      { designator: 'U1', from: 'CH32V203C8T6', to: 'GD32F103C8T6', reason: 'b' },
    ],
  }, graph);
  assert(!dupPlan.valid && dupPlan.errors.some((e) => e.includes('重复出现')), '同一位号重复的改版必须被 Schema 拒绝');
  checks.push('回归：空提议走裁决拒绝而非 Schema 失败；重复位号在 Schema 层拦截');

  // 回归：PAD_NET 重映射必须校验 componentId，不得误改其他器件的同编号焊盘；Name 属性公式不得被覆写
  {
    const filesCopy = loadProject(BASELINE);
    const pcbFile = filesCopy.get('pcb/Board1.epcb2');
    const decoyLine = `${JSON.stringify({ type: 'PAD_NET', ticket: 9999, id: JSON.stringify(['PAD_NET', '0000000000000002', '30', 'decoy']) })}||${JSON.stringify({ partitionId: '', padNet: 'DECOY_NET', padLen: 0, propagationDelay: 0, attrsMap: {} })}|`;
    const decoy = parseRecordStream(decoyLine, '<decoy>')[0];
    decoy.lineNo = 9001;
    pcbFile.records.push(decoy);
    const profiles = loadProfiles(join(SCENARIOS, 'profiles-remap-test.json'));
    const plan = JSON.parse(readFileSync(join(SCENARIOS, 'plan-remap-test.json'), 'utf8'));
    const decision = adjudicate(plan, graph, profiles);
    assert(decision.accepted, `合成档案换型应被接受：${decision.reasons.join('; ')}`);
    applyAdjudicated(filesCopy, decision.adjudicated);
    const padIds = pcbFile.records.filter((r) => r.shell.type === 'PAD_NET').map((r) => JSON.parse(r.shell.id));
    assert(padIds.some((p) => p[1] === '0000000000000001' && p[2] === '42'), 'U1 的 USART1_TX 焊盘 30 应被重映射为 42');
    assert(padIds.some((p) => p[1] === '0000000000000002' && p[2] === '30' && p[3] === 'decoy'), '其他器件的同编号焊盘 30 不得被误改');
    const nameAttr = filesCopy.get('sch/Main/P1.esch2').records.find((r) => r.shell.type === 'ATTR'
      && r.payload.parentId === '0000000000000001' && r.payload.key === 'Name');
    assert(nameAttr && nameAttr.payload.value === '={Value}', 'Name 属性公式 ={Value} 不得被覆写为硬编码型号');
    assert(parseRecordStream(serializeRecordStream(pcbFile.records)).length === pcbFile.records.length, '改写后的 PCB 记录流应可重新解析');
    checks.push('回归：PAD_NET 重映射按器件限定作用域；Name 公式保留');
  }

  // 回归：完整网表按「器件—焊盘—网络」映射校验；把焊盘错接到另一个仍然存在的网络也必须失败
  {
    const beforeFiles = loadProject(BASELINE);
    const beforeGraph = buildGraph(beforeFiles);
    const mutated = loadProject(BASELINE);
    const pcbFile = mutated.get('pcb/Board1.epcb2');
    const padRec = pcbFile.records.find((r) => r.shell.type === 'PAD_NET'
      && JSON.parse(r.shell.id)[1] === '0000000000000001' && JSON.parse(r.shell.id)[2] === '30');
    assert(padRec, '应找到 U1 焊盘 30 的 PAD_NET 记录');
    padRec.payload = { ...padRec.payload, padNet: 'USART1_RX' };
    padRec.dirty = true;
    const mapping = checkPadNetMapping(beforeGraph, buildGraph(mutated), { pinRemap: [] });
    assert(!mapping.passed && mapping.changed.length === 1, '焊盘从 USART1_TX 错接到已存在的 USART1_RX 时，完整网表检查必须失败');
    checks.push('回归：网表保留按器件-焊盘-网络完整映射校验（网络名集合不变也能拦截错接）');
  }

  // 回归：残留旧引用检查必须识别 UUID 形式、且不含旧型号字符串的 Symbol / Device 引用
  {
    const beforeFiles = loadProject(BASELINE);
    const beforeGraph = buildGraph(beforeFiles);
    const afterFiles = loadProject(BASELINE);
    const plan = JSON.parse(readFileSync(join(SCENARIOS, 'plan-mcu-swap.json'), 'utf8'));
    const decision = adjudicate(plan, beforeGraph, loadProfiles());
    assert(decision.accepted, `换型计划应被接受：${decision.reasons.join('; ')}`);
    applyAdjudicated(afterFiles, decision.adjudicated);
    const residual = checkResidualReferences(beforeGraph, buildGraph(afterFiles), decision.adjudicated);
    const fields = new Set(residual.items.map((i) => i.field));
    assert(fields.has('partId') && fields.has('symbol') && fields.has('device'), `UUID 形式的旧引用必须被识别，实际字段：${[...fields].join(',')}`);
    checks.push(`回归：残留检查识别 UUID 旧引用（${residual.items.length} 项：${[...fields].join(' / ')}）`);
  }

  // 回归：--dry-run 复验通过时报告与返回状态一致，且不落盘
  {
    const dryOut = join(OUT, 'case01-dry-run-out');
    rmSync(dryOut, { recursive: true, force: true });
    const dry = await runReSpin({
      projectDir: BASELINE,
      outDir: dryOut,
      request: '把主控 U1 换成 STM32F103C8T6',
      planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
      dryRun: true,
    });
    assert(dry.passed === true && dry.stage === 'dry-run' && dry.report.passed === true, `dry-run 通过时 pass 状态应一致：${JSON.stringify({ passed: dry.passed, stage: dry.stage, reportPassed: dry.report.passed })}`);
    assert(!existsSync(dryOut), 'dry-run 不得产生输出目录');
    checks.push('回归：--dry-run 复验通过返回 passed=true、报告一致且零落盘');
  }

  // 回归：输出目录与输入工程相同或互相包含时必须拒绝，原工程字节不变
  {
    const guardSrc = join(OUT, 'case01-guard-src');
    mkdirSync(OUT, { recursive: true });
    rmSync(guardSrc, { recursive: true, force: true });
    cloneProject(BASELINE, guardSrc);
    const before = hashDir(guardSrc);
    const sameOut = await runReSpin({
      projectDir: guardSrc,
      outDir: guardSrc,
      request: '把主控 U1 换成 STM32F103C8T6',
      planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
    });
    assert(!sameOut.passed && sameOut.stage === 'rollback' && sameOut.reasons.some((r) => r.includes('不能与输入工程目录相同')), '输出目录等于输入工程时必须拒绝');
    const nestedOut = await runReSpin({
      projectDir: guardSrc,
      outDir: join(guardSrc, 'nested-out'),
      request: '把主控 U1 换成 STM32F103C8T6',
      planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
    });
    assert(!nestedOut.passed && nestedOut.stage === 'rollback' && nestedOut.reasons.some((r) => r.includes('不能互相包含')), '输出目录位于输入工程内部时必须拒绝');
    assert(sameDir(before, hashDir(guardSrc)), '目录防护拒绝后原工程必须字节级不变');
    assert(!existsSync(join(guardSrc, 'nested-out')), '被拒绝的输出目录不得被创建');
    try { rmSync(guardSrc, { recursive: true, force: true }); } catch { /* Windows 下临时目录清理失败不影响断言 */ }
    checks.push('回归：输出目录等于/包含于输入工程时拒绝写入，原工程字节不变');
  }

  // 回归：PCB 缺少对应位号时不得静默通过，必须复验失败并回滚
  {
    const src = join(OUT, 'case01-missing-pcb-src');
    const out = join(OUT, 'case01-missing-pcb-out');
    mkdirSync(OUT, { recursive: true });
    rmSync(src, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
    cloneProject(BASELINE, src);
    const pcbPath = join(src, 'pcb', 'Board1.epcb2');
    const lines = readFileSync(pcbPath, 'utf8').split('\n').filter((line) => {
      const sep = line.indexOf('||');
      if (sep < 0) return true;
      try {
        const shell = JSON.parse(line.slice(0, sep));
        const payload = JSON.parse(line.slice(sep + 2).replace(/\|$/, ''));
        return !(shell.type === 'ATTR' && payload.parentId === '0000000000000001' && payload.key === 'Designator' && payload.value === 'U1');
      } catch { return true; }
    });
    writeFileSync(pcbPath, lines.join('\n'), 'utf8');
    const res = await runReSpin({
      projectDir: src,
      outDir: out,
      request: '把主控 U1 换成 STM32F103C8T6',
      planFile: join(SCENARIOS, 'plan-mcu-swap.json'),
    });
    assert(!res.passed && res.stage === 'rollback', 'PCB 缺少 U1 位号时必须复验失败并回滚');
    assert(res.report.verification?.bomCheck?.passed === false, '复验报告必须记录 BOM/PCB 双端校验失败');
    assert(!existsSync(out), 'PCB 联动失败回滚后不得留下输出工程');
    try { rmSync(src, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
    checks.push('回归：PCB 缺少目标位号时 BOM 双端校验失败并事务回滚，不静默通过');
  }

  // 回归：裁决要求重映射的 PAD_NET 缺失（漏改）时必须失败回滚
  {
    const src = join(OUT, 'case01-missing-pad-src');
    const out = join(OUT, 'case01-missing-pad-out');
    mkdirSync(OUT, { recursive: true });
    rmSync(src, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
    cloneProject(BASELINE, src);
    const pcbPath = join(src, 'pcb', 'Board1.epcb2');
    const lines = readFileSync(pcbPath, 'utf8').split('\n').filter((line) => {
      const sep = line.indexOf('||');
      if (sep < 0) return true;
      try {
        const shell = JSON.parse(line.slice(0, sep));
        if (shell.type !== 'PAD_NET') return true;
        const parts = JSON.parse(shell.id);
        return !(parts[1] === '0000000000000001' && parts[2] === '30');
      } catch { return true; }
    });
    writeFileSync(pcbPath, lines.join('\n'), 'utf8');
    const res = await runReSpin({
      projectDir: src,
      outDir: out,
      request: '【测试机制】换到合成测试器件 DEMO_REMAP_MCU 并重映射 USART1 焊盘',
      planFile: join(SCENARIOS, 'plan-remap-test.json'),
      profilesPath: join(SCENARIOS, 'profiles-remap-test.json'),
    });
    assert(!res.passed && res.stage === 'rollback', '裁决要求的 PAD_NET 重映射缺失时必须失败回滚');
    assert(res.report.verification?.padRemapCheck?.passed === false, '复验报告必须记录焊盘重映射落实检查失败');
    assert(res.report.verification?.padRemapCheck?.items?.some((i) => i.signal === 'USART1_TX' && i.applied === false), '报告应指出未落实的 USART1_TX 重映射');
    assert(!existsSync(out), '漏改焊盘回滚后不得留下输出工程');
    try { rmSync(src, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
    checks.push('回归：PAD_NET 重映射漏改时 padRemapCheck 失败并事务回滚');
  }

  const d = doctor();
  checks.push(`EDA CLI ${cliVersion() ?? 'unknown'}；编辑器端点 ${d.ok ? '已连接' : '未连接（format validate 不依赖编辑器）'}`);
  return { name: '案例 1 · 工程解析 + 官方格式校验 + 越权指令拦截', checks };
}