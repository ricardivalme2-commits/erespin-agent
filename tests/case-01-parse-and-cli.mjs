import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, BASELINE, ROOT, SCENARIOS } from './harness.mjs';
import { loadProject, parseRecordStream, serializeRecordStream } from '../src/core/records.mjs';
import { buildGraph, projectSummary } from '../src/core/graph.mjs';
import { loadProfiles, adjudicate } from '../src/core/pinmap.mjs';
import { applyAdjudicated } from '../src/core/eco.mjs';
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

  const d = doctor();
  checks.push(`EDA CLI ${cliVersion() ?? 'unknown'}；编辑器端点 ${d.ok ? '已连接' : '未连接（format validate 不依赖编辑器）'}`);
  return { name: '案例 1 · 工程解析 + 官方格式校验 + 越权指令拦截', checks };
}