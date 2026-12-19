import { semanticDiff } from './graph.mjs';

export function buildEcoReport(context) {
  const {
    request, plan, adjudication, changeLog, verification, llmRecord,
    beforeGraph, afterGraph, startedAt, finishedAt, outputDir,
  } = context;
  const diff = afterGraph ? semanticDiff(beforeGraph, afterGraph) : null;
  return {
    schema: 'erespin-eco-report/1',
    topic: '#嘉立创EDA AI生态热身赛',
    request,
    startedAt,
    finishedAt,
    durationMs: new Date(finishedAt).getTime() - new Date(startedAt).getTime(),
    outputDir: outputDir ?? null,
    llm: llmRecord ?? null,
    plan,
    adjudication: adjudication ? { accepted: adjudication.accepted, reasons: adjudication.reasons, warnings: adjudication.warnings, signalChecks: adjudication.signalChecks } : null,
    changeCount: changeLog?.length ?? 0,
    changes: changeLog ?? [],
    semanticDiff: diff,
    verification: verification ?? null,
    scope: 'metadata-only',
    libraryRebindRequired: Boolean(verification?.residualReferenceCheck?.items?.length),
    passed: Boolean(verification?.passed),
  };
}

export function renderEcoMarkdown(report) {
  const L = [];
  L.push('# ReSpin 工程变更报告（ECO）');
  L.push('');
  L.push('> #嘉立创EDA AI生态热身赛');
  L.push('');
  L.push(`- 改版诉求：${report.request}`);
  L.push(`- 执行时间：${report.startedAt} → ${report.finishedAt}（${report.durationMs} ms）`);
  L.push(`- 模型：${report.llm ? `${report.llm.provider} / ${report.llm.model}${report.llm.simulated ? '（离线回放，仅用于单元自测）' : ''}` : '未启用（使用预置 ChangePlan）'}`);
  if (report.llm?.error) L.push(`- 模型调用错误：${report.llm.error}`);
  L.push(`- 结论：**${report.passed ? '记录级元数据改版复验通过（非完整换型完成）' : '未通过 / 已回滚'}**`);
  L.push(`- 改版范围：记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用${report.libraryRebindRequired ? '，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC' : ''}`);
  L.push('');
  L.push('## 1. 模型提议与内核裁决');
  L.push('');
  if (report.plan) {
    L.push('```json');
    L.push(JSON.stringify(report.plan, null, 2));
    L.push('```');
  }
  if (report.adjudication) {
    L.push('');
    L.push(`- 裁决结果：${report.adjudication.accepted ? '接受' : '拒绝'}`);
    if (report.adjudication.reasons.length) {
      L.push('- 拒绝理由：');
      for (const r of report.adjudication.reasons) L.push(`  - ${r}`);
    }
    if (report.adjudication.warnings.length) {
      L.push('- 提示：');
      for (const w of report.adjudication.warnings) L.push(`  - ${w}`);
    }
    if (report.adjudication.signalChecks.length) {
      L.push('- 引脚信号核验：');
      for (const s of report.adjudication.signalChecks) L.push(`  - ${s.designator}: ${s.from} → ${s.to}，核验 ${s.signalCount} 个信号`);
    }
  }
  L.push('');
  L.push('## 2. 记录级变更清单');
  L.push('');
  if (!report.changes.length) L.push('_无写入（裁决拒绝或 dry-run）。_');
  else {
    L.push('| 文件 | 行 | 类型 | 变更 | 原因 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const c of report.changes) {
      const b = typeof c.before === 'object' ? JSON.stringify(c.before) : String(c.before);
      const a = typeof c.after === 'object' ? JSON.stringify(c.after) : String(c.after);
      L.push(`| \`${c.path}\` | ${c.lineNo} | ${c.kind} | \`${short(b)}\` → \`${short(a)}\` | ${c.reason} |`);
    }
  }
  L.push('');
  L.push('## 3. 闭环复验');
  L.push('');
  const v = report.verification;
  if (!v) L.push('_未执行_');
  else {
    const cli = v.cliValidation ?? [];
    const allOk = cli.length > 0 && cli.every((x) => x.ok);
    const skippedCount = cli.filter((x) => x.skipped).length;
    const okOrSkipped = cli.every((x) => x.ok || x.skipped);
    const cliSummary = allOk ? '全部通过' : (okOrSkipped && skippedCount > 0 ? `通过（${skippedCount} 个 SKIPPED）` : '存在失败');
    L.push(`- 官方 \`lceda-pro format validate\`：${cli.length} 个记录流文件，${cliSummary}（mode=${v.mode ?? '-'}；该校验只验证单文档格式，不交叉验证器件库引用）`);
    L.push(`- 约束锁定断言：${v.lockCheck?.passed ? '通过' : '未通过'}（${v.lockCheck?.changedLines.length ?? 0} 行授权改动，${v.lockCheck?.violations.length ?? 0} 条违规）`);
    L.push(`- 网表保留检查（器件-焊盘-网络完整映射）：${v.netlistCheck?.passed ? '通过' : '未通过'}（新增网络 ${v.netlistCheck?.addedNets.length ?? 0} / 丢失网络 ${v.netlistCheck?.removedNets.length ?? 0}；焊盘映射差异 ${v.netlistCheck?.padNetCheck?.changed?.length ?? 0} 处）`);
    L.push(`- 焊盘重映射落实检查：${v.padRemapCheck?.passed ? '通过' : '未通过'}（裁决要求 ${v.padRemapCheck?.items?.length ?? 0} 处，逐条恰好执行一次）`);
    L.push(`- BOM 双端一致性（原理图四项；PCB 必检型号/立创编号/值，PCB 端存在厂商料号时一并校验）：${v.bomCheck?.passed ? '通过' : '未通过'}`);
    if (v.lockCheck?.violations?.length) {
      for (const x of v.lockCheck.violations) L.push(`  - ❌ ${x.code}: ${x.message}`);
    }
    if (v.residualReferenceCheck) {
      L.push(`- 残留旧器件引用检查（不阻断）：${v.residualReferenceCheck.passed ? '无残留' : `${v.residualReferenceCheck.items.length} 项残留`}——${v.residualReferenceCheck.note}`);
      for (const it of v.residualReferenceCheck.items.slice(0, 5)) {
        L.push(`  - ${it.designator}（${it.domain}）的 ${it.field} 仍指向旧器件：\`${it.value}\``);
      }
    }
  }
  L.push('');
  return L.join('\n');
}

function short(s) {
  const t = s.replace(/\|/g, '\\|');
  return t.length > 70 ? `${t.slice(0, 67)}...` : t;
}