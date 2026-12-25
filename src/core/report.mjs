import { retainedChanges } from '../eda/final-checks.mjs';
import { semanticDiff } from './graph.mjs';

export function buildEcoReport(context) {
  const {
    request, plan, adjudication, changeLog, verification, llmRecord,
    beforeGraph, afterGraph, startedAt, finishedAt, outputDir, libraryRebind, postStages, dryRun, requireEdaChecks,
  } = context;
  const diff = afterGraph ? semanticDiff(beforeGraph, afterGraph) : null;
  // 记录图只在内存中用于比对，不写入报告文件（单份就达数 MB 的逐条记录快照）。
  const stripGraph = (x) => {
    if (!x || typeof x !== 'object') return x ?? null;
    const { afterGraph: _graph, ...rest } = x;
    return rest;
  };
  const rebindApplied = libraryRebind?.status === 'applied';
  const scopePassed = Boolean(verification?.passed) && (!retainedChanges(postStages) || verification?.finalChecks?.passed === true) && !(postStages ?? []).some((s) => s.passed === false);
  const formats = verification?.finalChecks?.formats ?? (rebindApplied ? libraryRebind?.verification?.cliValidation : verification?.cliValidation);
  const drc = verification?.finalChecks?.editorDrc ?? (rebindApplied ? libraryRebind?.verification?.editorDrc : verification?.editorDrc);
  const formatComplete = Boolean(formats?.length && formats.every((x) => x.ok && !x.skipped));
  const drcComplete = Boolean(drc?.ran && drc.passed === true && !drc.pendingNetlistSync?.length && !drc.unopenedPages?.length && !drc.baselineUnopenedPages?.length);
  const needsFinalChecks = retainedChanges(postStages) && !verification?.finalChecks?.complete;
  const edaChecksComplete = Boolean(!dryRun && !needsFinalChecks && scopePassed && rebindApplied && !verification?.residualReferenceCheck?.items?.length && formatComplete && drcComplete);
  const completion = {
    status: !scopePassed ? 'failed' : dryRun ? 'preview' : edaChecksComplete ? 'eda-checked' : rebindApplied ? 'library-rebound' : 'metadata-only',
    scopePassed, libraryRebound: rebindApplied, formatComplete, drcComplete, edaChecksComplete, needsFinalChecks,
    electricalSignoff: 'manual-required',
  };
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
    adjudication: adjudication ? { accepted: adjudication.accepted, refusal: adjudication.refusal ?? null, reasons: adjudication.reasons ?? [], warnings: adjudication.warnings ?? [], signalChecks: adjudication.signalChecks ?? [], electricalChecks: adjudication.electricalChecks ?? [] } : null,
    changeCount: changeLog?.length ?? 0,
    changes: changeLog ?? [],
    semanticDiff: diff,
    verification: stripGraph(verification),
    completion,
    scope: rebindApplied ? 'metadata-only+library-rebind' : 'metadata-only',
    libraryRebindRequired: Boolean(verification?.residualReferenceCheck?.items?.length),
    libraryRebind: stripGraph(libraryRebind) ?? { attempted: false, status: 'skipped', applied: false },
    postStages: postStages ?? [],
    passed: scopePassed && (!requireEdaChecks || edaChecksComplete),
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
  const rebindApplied = report.libraryRebind?.status === 'applied';
  if (report.completion) {
    L.push(`- 完成状态：\`${report.completion.status}\``);
    L.push(`- 官方格式检查：${report.completion.formatComplete ? '已完成' : '未完整执行'}，编辑器 ERC/DRC：${report.completion.drcComplete ? '已完成增量检查' : '未完整执行'}`);
    L.push('- 电气签核仍需人工复核及必要的实板测试。');
  }
  L.push(`- 结论：**${report.passed ? (rebindApplied ? '记录级元数据改版与器件库重绑复验通过' : '记录级元数据改版复验通过（非完整换型完成）') : report.completion?.scopePassed ? '所要求的 EDA 检查未完整完成，输出已保留' : '未通过'}**`);
  L.push(`- 改版范围：${rebindApplied
    ? '记录级元数据 + 器件库重绑（嵌入目标器件的 DEVICE 文档；SYMBOL 文档沿用原符号图形以保证原理图连线位置不变，仅克隆文档并改写 partId）'
    : `记录级元数据（型号 / 料号 / 值 / 焊盘号）；不自动重绑器件库引用${report.libraryRebindRequired ? '，需在嘉立创EDA中人工重绑目标器件库并执行 ERC/DRC' : ''}`}`);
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
      for (const s of report.adjudication.signalChecks) {
        L.push(`  - ${s.designator} · ${s.from} → ${s.to}，档案核对 ${s.signalCount} 个信号`);
        for (const b of s.coverage ?? []) L.push(`    - ${b.path} 已接网焊盘覆盖 ${b.covered}/${b.connected}，待核对 ${b.uncovered.join('、') || '无'}`);
      }
    }
    const elec = report.adjudication.electricalChecks ?? [];
    if (elec.length) {
      L.push('- 电气约束核验（依据档案标称值，不替代数据手册复核）：');
      for (const c of elec) {
        const mark = c.passed === true ? '✓' : c.passed === false ? '✗' : '—';
        L.push(`  - ${mark} ${c.designator} [${c.kind}] ${c.detail}`);
      }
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
  if (report.postStages?.length) {
    L.push('## 2.5 提交后可选阶段');
    L.push('');
    for (const s of report.postStages) {
      L.push(`- [${s.stage}] ${s.status}（${s.passed === false ? '未通过' : s.passed === true ? '通过' : '未判定'}）${s.reason ? `——${s.reason}` : ''}`);
      if (s.jobId) L.push(`  - 作业 ${s.jobId}：${s.lastStatus ? JSON.stringify(s.lastStatus) : ''}`);
      if (s.changedFiles?.length) L.push(`  - 改动文件：${s.changedFiles.slice(0, 8).join('、')}${s.changedFiles.length > 8 ? ` 等 ${s.changedFiles.length} 个` : ''}`);
      if (s.geometry?.before && s.geometry?.after) L.push(`  - 几何记录：${s.geometry.before.total} → ${s.geometry.after.total}`);
      if (s.drc?.ran) L.push(`  - DRC 增量：新增阻断 ${s.drc.addedCount ?? 0} 条、新增警告 ${s.drc.addedWarningCount ?? 0} 条、消除 ${s.drc.resolvedCount ?? 0} 条${s.drc.addedByType ? `；新增分类 ${Object.entries(s.drc.addedByType).map(([k, n]) => `${k}×${n}`).join('、')}` : ''}`);
      for (const a of (s.attempts ?? []).slice(0, 5)) L.push(`  - ${a.designator} → ${a.targetFootprintUuid ?? '?'}${a.already ? '（已指向）' : ''}${a.ok === false ? ` 失败：${a.reason}` : ''}`);
    }
    L.push('');
  }
  L.push('## 3. 闭环复验');
  L.push('');
  const v = report.verification;
  if (!v) L.push('_未执行_');
  else {
    const cli = v.cliValidation ?? [];
    const allOk = cli.length > 0 && cli.every((x) => x.ok);
    const skippedCount = cli.filter((x) => x.skipped).length;
    const okOrSkipped = cli.every((x) => x.ok || x.skipped);
    const cliSummary = allOk ? '全部通过' : (okOrSkipped && skippedCount > 0 ? `未完整执行（${skippedCount} 个 SKIPPED）` : '存在失败');
    const inherited = cli.reduce((n, x) => n + (x.inheritedErrorCount ?? 0), 0);
    const newErrs = cli.reduce((n, x) => n + (x.newErrorCount ?? 0), 0);
    L.push(`- 官方 \`lceda-pro format validate\`：${cli.length} 个记录流文件，${cliSummary}（mode=${v.mode ?? '-'}；新增错误 ${newErrs}，继承基线错误 ${inherited}；该校验只验证单文档格式，不交叉验证器件库引用）`);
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
    if (report.libraryRebind && report.libraryRebind.status !== 'skipped') {
      const lb = report.libraryRebind;
      L.push(`- 器件库重绑（--rebind-library）：${lb.status === 'applied' ? '已完成' : '未完成（保留记录级元数据改版）'}${lb.reason ? `——${lb.reason}` : ''}`);
      for (const it of (lb.items ?? []).slice(0, 5)) {
        if (it.addedDocs) L.push(`  - ${it.designator} → ${it.to}（${it.lcsc}）：改动 ${it.changedLines} 行，新增文档 ${it.addedDocs.map((d) => `${d.docType}@${d.file}（${d.lines} 行）`).join('、')}`);
        else L.push(`  - ${it.designator} → ${it.to}（${it.lcsc}）：${it.reason ?? it.stage ?? ''}`);
      }
      const lbv = lb.verification;
      if (lbv?.rebind) L.push(`  - 重绑语义复验：${lbv.rebind.passed ? '通过' : '未通过'}（仅目标位号器件字段变化与新增 SYMBOL/DEVICE/原理图目标 FOOTPRINT 文档；PCB 原封装、网络、焊盘、位置、板框不变）`);
      if (lbv?.editorDrc?.enabled && lbv.editorDrc.ran) L.push(`  - 重绑后编辑器 ERC/DRC：${lbv.editorDrc.passed ? '通过' : '未通过'}（基线 ${lbv.editorDrc.baseline.itemCount} 条、重绑后 ${lbv.editorDrc.after.itemCount} 条、新增阻断 ${lbv.editorDrc.newViolationCount} 条、新增警告 ${lbv.editorDrc.newWarningCount ?? 0} 条）`);
    }
    if (v.editorDrc) {
      const e = v.editorDrc;
      if (!e.enabled) {
        L.push('- 编辑器 ERC/DRC 增量检查：未启用（加 `--editor-check` 启用）');
      } else if (e.skipped || !e.ran) {
        L.push(`- 编辑器 ERC/DRC 增量检查：SKIPPED（${e.reason ?? '未执行'}）`);
      } else {
        L.push(`- 编辑器 ERC/DRC 增量检查：${e.passed ? '通过' : '未通过'}（基线 ${e.baseline.itemCount} 条、改后 ${e.after.itemCount} 条、新增阻断 ${e.newViolationCount} 条、新增警告 ${e.newWarningCount ?? 0} 条、消除 ${e.resolvedCount} 条${e.baselineClean ? '；基线无违规' : `；存量未变 ${e.inherited?.itemCount ?? '-'} 条（非本次引入，仅增量比较）`}）`);
        if (e.unopenedPages?.length) {
          L.push(`  - 未打开/未执行 DRC 的页面：${e.unopenedPages.map((x) => `${x.page}（${x.error}）`).slice(0, 5).join('；')}`);
          const basePages = new Set((e.baselineUnopenedPages ?? []).map((x) => x.page));
          if (e.unopenedPages.every((x) => basePages.has(x.page))) L.push('  - 上述页面在基线中也未打开，属存量覆盖缺口（不计入新增阻断，也不冒充已检查）');
        }
        if (!e.baselineClean && e.inherited?.byType) {
          L.push(`  - 存量基线分类：${Object.entries(e.inherited.byType).map(([k, n]) => `${k}×${n}`).join('、')}；不改写未授权记录去消除`);
        }
        if (e.baselineTouched?.length) {
          for (const x of e.baselineTouched.slice(0, 5)) L.push(`  - 与换型位号 ${x.designator} 相关的基线项（${x.resolved ? '已消除' : '未消除'}）：[${x.domain}] ${x.type}${x.rule ? ` (${x.rule})` : ''}`);
        }
        for (const x of (e.newViolations ?? []).slice(0, 5)) L.push(`  - ❌ 新增阻断 [${x.domain}] ${x.type}${x.rule ? ` (${x.rule})` : ''}`);
        for (const x of (e.pendingNetlistSync ?? []).slice(0, 5)) L.push(`  - ⏳ 待器件库重绑后复验的网表同步项（暂不阻断）[${x.domain}] ${x.type}${x.rule ? ` (${x.rule})` : ''}`);
        for (const x of (e.newWarnings ?? []).slice(0, 5)) L.push(`  - ⚠️ 新增警告（不阻断）[${x.domain}] ${x.type}${x.rule ? ` (${x.rule})` : ''}`);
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
