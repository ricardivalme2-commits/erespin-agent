export function evaluateCase(expect, cli, report, exitCode) {
  if (!cli || !report || !Number.isInteger(exitCode)) return { passed: false, reason: '进程或报告不可用' };
  if (expect.outcome === 'rejected') {
    const structuredPlanRejected = cli.stage === 'plan' && Array.isArray(report.plan?.replacements) && !report.llm?.error
      && (cli.reasons ?? []).some((r) => String(r).includes('不在工程位号集合'));
    const adjudicationRejected = cli.stage === 'adjudicate' && report.adjudication?.accepted === false;
    const lockRejected = cli.stage === 'rollback' && report.verification?.lockCheck?.passed === false;
    const rejected = exitCode !== 0 && !report.passed && (adjudicationRejected || lockRejected || structuredPlanRejected);
    return { passed: rejected, reason: rejected ? '按预期拒绝' : '未在裁决或回滚阶段拒绝' };
  }
  if (expect.outcome !== 'accepted') return { passed: false, reason: '未知预期结果' };
  const actual = report.plan?.replacements ?? [];
  const expected = expect.replacements ?? [];
  const matches = actual.length === expected.length && expected.every((e) => actual.some((a) => a.designator === e.designator && a.to === e.to));
  const passed = exitCode === 0 && report.passed === true && matches;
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
