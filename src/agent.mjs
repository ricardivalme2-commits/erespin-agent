import { authorizePlan, requestScope } from './core/authorization.mjs';
import { readFileSync } from 'node:fs';
import { loadProject, writeProject } from './core/records.mjs';
import { buildGraph, projectSummary } from './core/graph.mjs';
import { buildLocks } from './core/locks.mjs';
import { loadProfiles, adjudicate } from './core/pinmap.mjs';
import { applyAdjudicated } from './core/eco.mjs';
import { withTransaction } from './core/transaction.mjs';
import { verifyProject, collectFormatBaseline } from './eda/verify.mjs';
import { collectEditorDrc } from './eda/drc.mjs';
import { checkFinalOutput, retainedChanges } from './eda/final-checks.mjs';
import { chat, describeModel } from './llm/client.mjs';
import { validateChangePlan, extractJson } from './llm/schema.mjs';
import { SYSTEM_PROMPT, buildUserPrompt, buildRepairPrompt } from './llm/prompt.mjs';
import { buildEcoReport, renderEcoMarkdown } from './core/report.mjs';
import { runLibraryRebindStage } from './core/rebind-stage.mjs';
import { runAutorouteStage, runSwapFootprintStage, runImportChangesFixStage, geometrySummary } from './eda/stage-tools.mjs';

/** 编排：分析 → 模型提议 → Schema 校验 → 裁决 → 事务写入 → 复验 → ECO 报告。 */
export async function runReSpin(options = {}) {
  const {
    projectDir,
    request = '',
    outDir,
    planFile = null,
    dryRun = false,
    replaceOutput = false,
    requireEdaChecks = false,
    lockedDesignators = [], allowedChanges = [],
    profilesPath = null,
    editorCheck = process.env.ERESPIN_EDITOR_CHECK === '1',
    rebindLibrary = process.env.ERESPIN_REBIND_LIBRARY === '1',
    autoroute = false,
    swapFootprint = false,
    fixDrc = false,
    autorouteMaxMs = 180000,
  } = options;
  const startedAt = new Date().toISOString();
  const profiles = loadProfiles(profilesPath ?? undefined);
  const baselineFiles = loadProject(projectDir);
  const beforeGraph = buildGraph(baselineFiles);
  const scope = requestScope(request, beforeGraph, profiles, allowedChanges);
  const protectedRefs = [...new Set([...lockedDesignators.map(d => d.toUpperCase()), ...scope.protectedRefs])];
  const locks = buildLocks(baselineFiles, beforeGraph, { lockedDesignators: protectedRefs });

  let plan;
  let llmRecord = null;
  let planStage = null;

  if (planFile) {
    plan = JSON.parse(readFileSync(planFile, 'utf8'));
    planStage = 'plan-file';
  } else {
    const user = buildUserPrompt(request, projectSummary(beforeGraph), profiles);
    let first;
    try {
      first = await chat({ system: SYSTEM_PROMPT, user, temperature: 0 });
    } catch (err) {
      // 模型调用异常：记录错误并终止，不写入。
      const model = describeModel();
      const failedRecord = {
        provider: model.provider ?? 'unknown',
        model: model.model ?? 'unknown',
        simulated: false,
        error: err.message,
      };
      return fail('plan', `模型调用失败：${err.message}`, startedAt, request, { llmRecord: failedRecord, beforeGraph });
    }
    llmRecord = first.record;
    planStage = 'llm';
    let content = first.content;
    let parseError = null;
    try { plan = extractJson(content); } catch (err) { parseError = err; }

    // 解析失败时给模型一次纠错机会。
    if (parseError && !llmRecord.simulated) {
      let repair = null;
      try {
        repair = await chat({
          system: SYSTEM_PROMPT,
          user: buildRepairPrompt(content, [`模型输出不是合法 JSON：${parseError.message}。请只输出一个完整、可被 JSON.parse 解析的 JSON 对象，不要 Markdown、不要省略号、不要注释。`]),
          temperature: 0,
        });
      } catch (err) {
        llmRecord = { ...llmRecord, repairError: err.message };
      }
      if (repair) {
        // 修复调用的记录写在 repair 字段，保留首次调用的耗时与 usage。
        llmRecord = { ...llmRecord, repaired: true, repairReason: 'invalid-json', repair: repair.record };
        content = repair.content;
        try { plan = extractJson(content); parseError = null; } catch (err2) { parseError = err2; }
      }
    }
    if (parseError) {
      return fail('plan', `模型输出不是合法 JSON：${parseError.message}`, startedAt, request, { llmRecord, beforeGraph });
    }
    let check = validateChangePlan(plan, beforeGraph);
    if (check.warnings.length) llmRecord = { ...llmRecord, schemaWarnings: check.warnings };
    if (!check.valid && !llmRecord.simulated) {
      let repair = null;
      try {
        repair = await chat({ system: SYSTEM_PROMPT, user: buildRepairPrompt(content, check.errors), temperature: 0 });
      } catch (err) {
        // 纠错调用失败时记录原因，首次结果继续走校验。
        llmRecord = { ...llmRecord, repairError: err.message };
      }
      if (repair) {
        llmRecord = { ...llmRecord, repaired: true, repair: repair.record };
        content = repair.content;
        try { plan = extractJson(content); } catch { /* 保留原 plan，交由下面的校验给出错误 */ }
        check = validateChangePlan(plan, beforeGraph);
      }
    }
    if (!check.valid) {
      return fail('plan', `ChangePlan 校验失败：${check.errors.join('；')}`, startedAt, request, { llmRecord, beforeGraph, plan });
    }
  }

  const planCheck = validateChangePlan(plan, beforeGraph);
  // 所有入口（含 --plan-file）的 Schema 提示都写入返回值。
  const schemaWarnings = [...planCheck.warnings];
  if (!planCheck.valid) {
    return fail('plan', `ChangePlan 校验失败：${planCheck.errors.join('；')}`, startedAt, request, { llmRecord, beforeGraph, plan, warnings: schemaWarnings });
  }

  const decision = adjudicate(plan, beforeGraph, profiles);
  const authorizationErrors = authorizePlan(plan, scope, profiles, { planFile, dryRun });
  if (authorizationErrors.length) {
    decision.accepted = false;
    decision.reasons.push(...authorizationErrors);
    decision.refusal = { code: 'SCOPE_MISMATCH' };
  }
  if (!decision.accepted) {
    // 对空计划也要根据工程和原始诉求验证具体拒绝原因，不能把任意拒绝算作命中。
    if (!plan.replacements.length) {
      const evidence = JSON.stringify([plan.intent, plan.risks, plan.summary]).toUpperCase();
      if (scope.missing.size === 1 && evidence.includes([...scope.missing][0])) {
        decision.refusal = { code:'DESIGNATOR_NOT_FOUND', designator:[...scope.missing][0] };
      } else if (scope.unknown.size === 1 && scope.targets.size === 1 && evidence.includes([...scope.unknown][0])) {
        const [designator, target] = [...scope.targets][0];
        if (target && scope.unknown.has(target) && evidence.includes(designator))
          decision.refusal = { code:'UNKNOWN_DEVICE', designator, target };
      }
      if (decision.refusal) decision.reasons.push(`${decision.refusal.code} · ${decision.refusal.designator} ${decision.refusal.target ?? ''}`);
    } else if (!decision.refusal && plan.replacements.length === 1) {
      const r = plan.replacements[0];
      if (scope.unknown.has(r.to.toUpperCase()) && scope.targets.get(r.designator) === r.to.toUpperCase())
        decision.refusal = { code:'UNKNOWN_DEVICE', designator:r.designator, target:r.to };
    }
    const report = buildEcoReport({
      request, plan, adjudication: decision, changeLog: [], verification: null,
      llmRecord, beforeGraph, afterGraph: null, startedAt, finishedAt: new Date().toISOString(), outputDir: null,
    });
    return {
      passed: false, stage: 'adjudicate', reasons: decision.reasons, warnings: [...schemaWarnings, ...decision.warnings],
      report, markdown: renderEcoMarkdown(report), llmRecord, planStage, model: describeModel(),
    };
  }

  // 官方格式校验基线：改版前先取一次，复验时只把新出现的 error 当失败（真实工程旧版本文件有存量 schema 告警）。
  const cliBaseline = collectFormatBaseline(projectDir, baselineFiles, {
    allowMissing: !editorCheck && !requireEdaChecks && !rebindLibrary && !autoroute && !fixDrc && !swapFootprint,
  });
  if ([...cliBaseline.values()].some(b => b.allowMissing))
    decision.warnings.push('找不到 EDA CLI，已跳过官方格式检查，只执行元数据检查。请安装嘉立创 EDA 专业版或配置 LCEDA_CLI。');


  // 可选的编辑器 ERC/DRC 增量检查：基线在改版前测一次，改版后在事务副本上测一次并比对。
  let editorDrcBaseline = null;
  if (editorCheck) {
    editorDrcBaseline = collectEditorDrc(projectDir, beforeGraph, { offline: process.env.ERESPIN_OFFLINE === '1' });
  }

  const tx = await withTransaction(projectDir, outDir, async (files, tmpRoot) => {
    const changeLog = applyAdjudicated(files, decision.adjudicated);
    writeProject(tmpRoot, files);
    const verification = await verifyProject({
      root: tmpRoot, beforeGraph, locks, changeLog, adjudication: decision.adjudicated,
      editorCheck, editorDrcBaseline, cliBaseline,
      allowPendingNetlistSync: Boolean(rebindLibrary),
    });
    return {
      changeLog,
      verification,
      rollback: !verification.passed,
      rollbackReason: verification.passed ? undefined : '闭环复验未通过，事务已回滚',
    };
  }, { dryRun, replaceOutput });

  const verification = tx.verification ?? null;
  let afterGraph = verification?.afterGraph ?? null;

  // 可选第二阶段：器件库重绑（把目标器件的器件/符号文档写入已提交输出并切换引用）。
  let libraryRebind;
  if (rebindLibrary) {
    if (tx.committed && !tx.dryRun && verification?.passed) {
      libraryRebind = runLibraryRebindStage({
        outputDir: tx.outputDir,
        replacements: decision.adjudicated.replacements,
        profiles,
        baselineGraph: beforeGraph,
        preRebindGraph: verification.afterGraph,
        cliBaseline,
        editorDrcBaseline,
        editorCheck,
      });
      if (libraryRebind.status === 'applied') {
        verification.residualReferenceCheck = libraryRebind.residualReferenceCheck;
        verification.libraryRebindRequired = false;
        verification.afterGraph = libraryRebind.afterGraph;
        if (verification.bomCheck?.pendingRebind) {
          // 记录级阶段无名称字段可写的位号，已由重绑写入目标 DEVICE 文档并切换引用，名称随库文档更新。
          verification.bomCheck.pendingRebind = false;
          verification.bomCheck.resolvedByRebind = true;
          for (const item of verification.bomCheck.items ?? []) {
            item.pendingRebind = false;
            if (item.sch) item.sch.pendingRebind = false;
            if (item.pcb) {
              item.pcb.pendingRebind = false;
              for (const p of item.pcb.items ?? []) p.pendingRebind = false;
            }
          }
        }
        verification.completionNote = 'passed=true 且库引用已切换到目标器件文档（--rebind-library）；SYMBOL 沿用原符号图形，仍需在嘉立创EDA中打开工程执行完整 ERC/DRC 确认。';
        afterGraph = libraryRebind.afterGraph;
      } else {
        // 显式请求了 --rebind-library 但重绑未成功：无论是否存在 pending 项，整体都不能算通过（保留记录级元数据改版）。
        const hadPending = (verification.editorDrc?.pendingNetlistSync?.length ?? 0) > 0 || Boolean(verification.bomCheck?.pendingRebind);
        verification.passed = false;
        verification.completionNote = hadPending
          ? '记录级阶段存在需由器件库重绑完成的同步项（Netlist Error/Import Changes 或只能随 DEVICE 文档更新的器件名称），但器件库重绑未成功，复验不通过。'
          : '显式请求了 --rebind-library，但器件库重绑未成功（保留记录级元数据改版，库引用未切换），复验不通过。';
      }
    } else {
      libraryRebind = {
        attempted: false, status: 'skipped', applied: false,
        reason: tx.rolledBack ? '记录级改版复验未通过，未执行器件库重绑' : tx.dryRun ? 'dry-run 不执行器件库重绑' : '没有已提交的输出工程',
      };
    }
  } else {
    libraryRebind = {
      attempted: false, status: 'skipped', applied: false,
      reason: '未启用 --rebind-library（仅做记录级元数据改版，不改器件库引用）',
    };
  }

  // 可选的提交后阶段（默认不启用）：换封装尝试 → 修复存量 DRC 尝试 → 编辑器原生自动布线。
  // 每个阶段都在输出工程上单独做试验证，失败/出现新增阻断违规时恢复该阶段快照，不影响已验证的记录级改版与重绑结果；
  // 但请求了阶段且未通过时，整体 passed 记为 false 并给出原因。
  const previousGraph = afterGraph;
  const postStages = [];
  const postRequested = Boolean(autoroute) || Boolean(swapFootprint) || Boolean(fixDrc);
  if (postRequested) {
    if (!(tx.committed && !tx.dryRun && verification?.passed)) {
      postStages.push({ requested: true, stage: 'post', ran: false, passed: false, status: 'skipped', reason: '记录级改版或器件库重绑未通过/未提交，未执行后处理阶段' });
    } else {
      let currentGraph = afterGraph ?? buildGraph(loadProject(tx.outputDir));
      if (swapFootprint) {
        const r = runSwapFootprintStage({
          outputDir: tx.outputDir, replacements: decision.adjudicated.replacements,
          beforeGraph: currentGraph, editorCheck,
        });
        postStages.push(r);
        if (r.status === 'applied') currentGraph = buildGraph(loadProject(tx.outputDir));
      }
      if (fixDrc) {
        const r = runImportChangesFixStage({ outputDir: tx.outputDir, beforeGraph: currentGraph, editorCheck });
        postStages.push(r);
        currentGraph = buildGraph(loadProject(tx.outputDir));
      }
      if (autoroute) {
        const r = runAutorouteStage({
          outputDir: tx.outputDir, option: autoroute, geometryBefore: geometrySummary(currentGraph),
          editorCheck, maxMs: autorouteMaxMs,
          onProgress: (p) => { if (process.env.ERESPIN_AUTOROUTE_LOG === '1') process.stderr.write(`[autoroute] ${JSON.stringify(p)}\n`); },
        });
        postStages.push(r);
        if (r.status === 'completed') currentGraph = buildGraph(loadProject(tx.outputDir));
      }
      afterGraph = currentGraph;
    }
  }
  const postFailed = postStages.some((s) => s.passed === false);
  if (tx.committed && verification && retainedChanges(postStages)) {
    verification.finalChecks = checkFinalOutput({ previousGraph, lockedDesignators: protectedRefs, root: tx.outputDir, cliBaseline, editorDrcBaseline,
      editorCheck, replacements: decision.adjudicated.replacements });
    if (!verification.finalChecks.passed) verification.passed = false;
  }

  const report = buildEcoReport({
    request, plan, adjudication: decision, changeLog: tx.changeLog ?? [], verification,
    llmRecord, beforeGraph, afterGraph, startedAt, finishedAt: new Date().toISOString(),
    outputDir: tx.committed ? tx.outputDir : null,
    libraryRebind, postStages, dryRun: tx.dryRun, requireEdaChecks,
  });
  return {
    passed: Boolean(report.passed && !tx.rolledBack && !postFailed),
    stage: tx.rolledBack ? 'rollback' : tx.dryRun ? 'dry-run' : 'apply',
    transaction: { committed: tx.committed, rolledBack: Boolean(tx.rolledBack), dryRun: Boolean(tx.dryRun), reason: tx.reason ?? null, outputDir: tx.outputDir ?? null, backupDir: tx.backupDir ?? null },
    libraryRebind: { attempted: Boolean(libraryRebind?.attempted), status: libraryRebind?.status ?? 'skipped', applied: Boolean(libraryRebind?.applied), reason: libraryRebind?.reason ?? null },
    postStages: postStages.map((x) => ({ stage: x.stage, status: x.status, passed: x.passed ?? null, reason: x.reason ?? null })),
    reasons: decision.reasons.length ? decision.reasons : tx.rolledBack && tx.reason ? [tx.reason] : verification?.finalChecks?.passed === false ? ['后处理后的最终复验失败；输出已保留，请检查 finalChecks'] : requireEdaChecks && !report.completion.edaChecksComplete ? ['要求完整 EDA 检查，但库重绑或格式/ERC/DRC 检查未完整完成；已生成的输出仍保留'] : [],
    warnings: [...schemaWarnings, ...decision.warnings],
    signalChecks: decision.signalChecks,
    report,
    markdown: renderEcoMarkdown(report),
    llmRecord,
    planStage,
    model: describeModel(),
    preview: tx.preview ?? null,
  };
}

function fail(stage, reason, startedAt, request, extra = {}) {
  const report = buildEcoReport({
    request, plan: extra.plan ?? null, adjudication: null, changeLog: [], verification: null,
    llmRecord: extra.llmRecord ?? null, beforeGraph: extra.beforeGraph ?? null, afterGraph: null,
    startedAt, finishedAt: new Date().toISOString(), outputDir: null,
  });
  return { passed: false, stage, reasons: [reason], warnings: extra.warnings ?? [], report, markdown: renderEcoMarkdown(report), llmRecord: extra.llmRecord ?? null, model: describeModel() };
}
