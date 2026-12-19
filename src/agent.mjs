import { readFileSync } from 'node:fs';
import { loadProject, writeProject } from './core/records.mjs';
import { buildGraph, projectSummary } from './core/graph.mjs';
import { buildLocks } from './core/locks.mjs';
import { loadProfiles, adjudicate } from './core/pinmap.mjs';
import { applyAdjudicated } from './core/eco.mjs';
import { withTransaction } from './core/transaction.mjs';
import { verifyProject } from './eda/verify.mjs';
import { chat, describeModel } from './llm/client.mjs';
import { validateChangePlan, extractJson } from './llm/schema.mjs';
import { SYSTEM_PROMPT, buildUserPrompt, buildRepairPrompt } from './llm/prompt.mjs';
import { buildEcoReport, renderEcoMarkdown } from './core/report.mjs';

/**
 * 主编排：分析 → 模型提议 → Schema 校验 → 确定性裁决 → 事务写入 → 闭环复验 →（失败回滚）→ ECO 报告
 * 模型永远接触不到写文件的代码路径。
 */
export async function runReSpin(options = {}) {
  const {
    projectDir,
    request = '',
    outDir,
    planFile = null,
    dryRun = false,
    lockedDesignators = [],
    profilesPath = null,
  } = options;
  const startedAt = new Date().toISOString();
  const profiles = loadProfiles(profilesPath ?? undefined);
  const baselineFiles = loadProject(projectDir);
  const beforeGraph = buildGraph(baselineFiles);
  const locks = buildLocks(baselineFiles, beforeGraph, { lockedDesignators });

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
      // 模型侧异常（余额不足 / 鉴权 / 超时 / 网络）必须留证并安全终止，零写入、不崩溃。
      const model = describeModel();
      const failedRecord = {
        provider: model.provider ?? 'unknown',
        model: model.model ?? 'unknown',
        simulated: false,
        error: err.message,
      };
      return fail('plan', `模型调用失败（未产生任何写入）：${err.message}`, startedAt, request, { llmRecord: failedRecord, beforeGraph });
    }
    llmRecord = first.record;
    planStage = 'llm';
    let content = first.content;
    let parseError = null;
    try { plan = extractJson(content); } catch (err) { parseError = err; }

    // JSON 解析失败同样给模型一次纠错机会，不直接判死、也不改用预置结果冒充。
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
        // 保留首次调用的耗时 / usage，修复调用单独记录到 repair 字段，避免覆盖丢失证据。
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
        // 纠错调用失败不静默吞掉：记录原因，保留首次结果交由下面的校验给出明确失败结论。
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
  // Schema 提示对所有入口（含 --plan-file）都必须在返回结果中可见，不能只写入 llmRecord。
  const schemaWarnings = [...planCheck.warnings];
  if (!planCheck.valid) {
    return fail('plan', `ChangePlan 校验失败：${planCheck.errors.join('；')}`, startedAt, request, { llmRecord, beforeGraph, plan, warnings: schemaWarnings });
  }

  const decision = adjudicate(plan, beforeGraph, profiles);
  if (!decision.accepted) {
    const report = buildEcoReport({
      request, plan, adjudication: decision, changeLog: [], verification: null,
      llmRecord, beforeGraph, afterGraph: null, startedAt, finishedAt: new Date().toISOString(), outputDir: null,
    });
    return {
      passed: false, stage: 'adjudicate', reasons: decision.reasons, warnings: [...schemaWarnings, ...decision.warnings],
      report, markdown: renderEcoMarkdown(report), llmRecord, planStage, model: describeModel(),
    };
  }

  const tx = await withTransaction(projectDir, outDir, async (files, tmpRoot) => {
    const changeLog = applyAdjudicated(files, decision.adjudicated);
    writeProject(tmpRoot, files);
    const verification = verifyProject({
      root: tmpRoot, beforeGraph, locks, changeLog, adjudication: decision.adjudicated,
    });
    return {
      changeLog,
      verification,
      rollback: !verification.passed,
      rollbackReason: verification.passed ? undefined : '闭环复验未通过，事务已回滚',
    };
  }, { dryRun });

  const verification = tx.verification ?? null;
  const afterGraph = verification?.afterGraph ?? null;
  const report = buildEcoReport({
    request, plan, adjudication: decision, changeLog: tx.changeLog ?? [], verification,
    llmRecord, beforeGraph, afterGraph, startedAt, finishedAt: new Date().toISOString(),
    outputDir: tx.committed ? tx.outputDir : null,
  });
  return {
    passed: Boolean(verification?.passed && !tx.rolledBack),
    stage: tx.rolledBack ? 'rollback' : tx.dryRun ? 'dry-run' : 'apply',
    transaction: { committed: tx.committed, rolledBack: Boolean(tx.rolledBack), dryRun: Boolean(tx.dryRun), reason: tx.reason ?? null, outputDir: tx.outputDir ?? null },
    reasons: decision.reasons.length ? decision.reasons : (tx.rolledBack && tx.reason ? [tx.reason] : []),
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