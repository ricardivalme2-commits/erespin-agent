export function evaluateCase(expect, cli, report, exitCode) {
  if (!cli || !report || !Number.isInteger(exitCode)) return { passed: false, reason: '进程或报告不可用' };
  if (expect.outcome === 'rejected') {
    const lock = report.verification?.lockCheck;
    const refusal = report.adjudication?.refusal;
    const reps = report.plan?.replacements;
    const target = expect.designator;
    const guards = exitCode === 1 && report.passed === false && !report.llm?.error && !report.llm?.repairError
      && !report.outputDir && !cli.transaction?.committed && Array.isArray(reps) && Boolean(target);
    let relevant = false;
    if (expect.code === 'LOCKED_COMPONENT_CHANGED') {
      relevant = cli.stage === 'rollback' && cli.transaction?.rolledBack === true && lock?.passed === false
        && lock.violations.some(v => v.code === expect.code && v.designator === target)
        && reps?.length === 1 && reps[0].designator === target && reps[0].to === expect.target;
    } else if (expect.code === 'UNKNOWN_DEVICE' || expect.code === 'DESIGNATOR_NOT_FOUND') {
      relevant = cli.stage === 'adjudicate' && report.adjudication?.accepted === false
        && refusal?.code === expect.code && refusal.designator === target
        && (!expect.target || refusal.target === expect.target);
      if (expect.code === 'DESIGNATOR_NOT_FOUND' && cli.stage === 'plan')
        relevant = reps?.length === 1 && reps[0]?.designator === target
          && cli.reasons?.some(r=>r.includes(`designator=${target} 不在工程位号集合`));
    }
    const passed = Boolean(guards && relevant);
    return { passed, reason: passed ? `按预期拒绝 ${expect.code} · ${target}` : '拒绝原因、位号或输出状态与预期不符' };
  }
  if (expect.outcome !== 'accepted') return { passed: false, reason: '未知预期结果' };
  const actual = report.plan?.replacements ?? [];
  const expected = expect.replacements ?? [];
  const matches = actual.length === expected.length && expected.every((e) => actual.some((a) => a.designator === e.designator && a.to === e.to));
  const passed = exitCode === 0 && cli.transaction?.committed === true && report.passed === true && matches;
  return { passed, reason: passed ? '计划与预期一致' : '流程未通过或替换计划不匹配' };
}

export function totalUsage(llm) {
  if (!llm) return null;
  const usages = [llm.usage, llm.repair?.usage].filter(Boolean);
  if (!usages.length) return null;
  return { prompt_tokens: usages.reduce((n, u) => n + (u.prompt_tokens ?? 0), 0),
    completion_tokens: usages.reduce((n, u) => n + (u.completion_tokens ?? 0), 0) };
}

// 汇总只保留错误类别与 HTTP 状态，避免把厂商返回的账户信息写入汇总。
export function classifyRunFailure(verdict, cli, report) {
  if (verdict.passed) return null;
  const http = String(report?.llm?.error ?? '').match(/HTTP (\d{3})/);
  if (http) return { kind: 'provider-http', status: Number(http[1]) };
  if (report?.llm?.error) return { kind: 'provider-error' };
  if (!report || !cli) return { kind: 'process-or-report' };
  return { kind: cli.stage === 'plan' ? 'plan-validation' : 'unexpected-outcome' };
}

export function summarizeRuns(runs) {
  const passed = runs.filter((r) => r.passed).length;
  return { total: runs.length, passed, failed: runs.length - passed, successRate: runs.length ? passed / runs.length : null,
    elapsedMs: runs.reduce((n, r) => n + (r.elapsedMs ?? 0), 0),
    promptTokens: runs.reduce((n, r) => n + (r.usage?.prompt_tokens ?? 0), 0),
    completionTokens: runs.reduce((n, r) => n + (r.usage?.completion_tokens ?? 0), 0) };
}
