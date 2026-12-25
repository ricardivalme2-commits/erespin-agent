const advice = {
  plan: ['PLAN_INVALID', '检查模型配置或 ChangePlan JSON，可用 --plan-file 重现。'],
  adjudicate: ['PLAN_REJECTED', '核对位号、器件档案和替代关系，按报告中的拒绝理由调整诉求。'],
  rollback: ['VERIFICATION_FAILED', '查看报告中的锁定、网表、BOM 与格式检查结果。'],
  apply: ['APPLY_INCOMPLETE', '检查库重绑与后处理状态；需要完整检查时启用 --editor-check --rebind-library。'],
  'dry-run': ['PREVIEW_FAILED', '查看预览复验结果与拒绝理由。'],
};

export function resultDiagnostics(result) {
  const items = [];
  if (result.report?.verification?.cliValidation?.some(v=>v.unavailable && !v.skipped))
    items.push({code:'EDA_CLI_UNAVAILABLE',stage:'verification',message:'无法运行嘉立创 EDA 格式检查',
      action:'安装并检查 lceda-pro，或用 --offline --plan-file 仅执行离线预览和元数据换型。'});
  if (!result.passed) {
    const [code, action] = advice[result.stage] ?? ['OPERATION_FAILED', '检查输入路径与运行参数。'];
    const reasons = [...(result.reasons ?? [])];
    if (result.libraryRebind?.status === 'failed' && result.libraryRebind.reason) reasons.push(result.libraryRebind.reason);
    for (const stage of result.postStages ?? []) if (stage.passed === false && stage.reason) reasons.push(stage.reason);
    items.push({ code, stage: result.stage ?? 'unknown', message: reasons.join('；') || '操作未通过', action });
  }
  const completion = result.report?.completion;
  if (completion && !completion.edaChecksComplete && result.passed) {
    items.push({ code: 'EDA_CHECKS_INCOMPLETE', stage: 'verification', message: `完成状态 ${completion.status}`,
      action: '需要完整 EDA 增量检查时使用 --editor-check --rebind-library --require-eda-checks。' });
  }
  return items;
}

export function exceptionDiagnostic(err) {
  const code = err?.code === 'ENOENT' ? 'FILE_NOT_FOUND' : err instanceof SyntaxError ? 'INVALID_JSON' : 'CLI_ERROR';
  const action = code === 'FILE_NOT_FOUND' ? '确认工程、计划文件及工具路径存在。'
    : code === 'INVALID_JSON' ? '检查 JSON 文件语法和编码。' : '检查输入参数与依赖，必要时设置 ERESPIN_DEBUG=1 查看调用栈。';
  return { code, stage: 'cli', message: err?.message ?? String(err), action };
}
