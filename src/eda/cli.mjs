import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

/** 统一封装嘉立创EDA专业版 CLI（国内版 lceda-pro / 国际版 easyeda-pro）。 */
export function cliExecutable() {
  return process.env.LCEDA_CLI || process.env.EASYEDA_CLI || 'lceda-pro';
}

export function runCliRaw(args, options = {}) {
  const exe = cliExecutable();
  const r = spawnSync(exe, args, {
    encoding: 'utf8',
    timeout: options.timeout ?? 90000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.error) return { ok: false, stdout: '', stderr: r.error.message, code: 'SPAWN_FAILED' };
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '', status: r.status };
}

/** CLI 的所有命令都返回统一 JSON 信封；stdout 里可能夹带 Electron 日志，需挑出 JSON 行。 */
export function runCli(args, options = {}) {
  const raw = runCliRaw(args, options);
  const line = raw.stdout.split(/\r?\n/).find((l) => /^\s*\{\s*"ok"\s*:/.test(l));
  if (!line) {
    return { ok: false, error: { code: raw.code ?? 'NO_JSON_ENVELOPE', message: `${raw.stdout.slice(0, 300)} ${raw.stderr.slice(0, 300)}`.trim() } };
  }
  try { return JSON.parse(line.trim()); } catch (err) {
    return { ok: false, error: { code: 'BAD_JSON', message: err.message } };
  }
}

export function doctor() {
  const env = runCli(['doctor']);
  return { ok: env.ok === true && env.value?.connected === true, value: env.value ?? null, error: env.error ?? null };
}

export function cliVersion() {
  const raw = runCliRaw(['--help']);
  const m = raw.stdout.match(/JLCEDA Pro\s+([\w.]+)|EasyEDA Pro\s+([\w.]+)/i);
  return m ? (m[1] || m[2]) : null;
}

/**
 * 官方格式校验器：写盘前/改版后的强制门禁。
 * 注意顶层 ok 只代表命令执行成功，value.ok 才是格式校验结论。
 * 该校验只验证单文档格式；缺少 SYMBOL/FOOTPRINT/DEVICE 库文档时对库引用返回 REF_UNVERIFIABLE（info），不校验库引用语义一致性。
 */
export function formatValidate(filePath, options = {}) {
  const abs = resolve(filePath);
  const args = ['format', 'validate', '--file', abs];
  if (options.lenient) args.push('--lenient');
  const envelope = runCli(args);
  if (!envelope.ok && envelope.error && ['SPAWN_FAILED', 'NO_JSON_ENVELOPE'].includes(envelope.error.code)) {
    return {
      ok: false, unavailable: true, envelopeOk: false, validatorOk: null,
      reason: envelope.error.message, problems: [], errorCount: 0, warningCount: 0, infoCount: 0,
      command: `${cliExecutable()} ${args.join(' ')}`,
    };
  }
  const value = envelope.value ?? {};
  const problems = Array.isArray(value.problems) ? value.problems : [];
  const errors = problems.filter((p) => p.severity === 'error');
  return {
    ok: envelope.ok === true && value.ok === true && errors.length === 0,
    envelopeOk: envelope.ok,
    validatorOk: value.ok,
    problems,
    errorCount: errors.length,
    warningCount: problems.filter((p) => p.severity === 'warning').length,
    infoCount: problems.filter((p) => p.severity === 'info').length,
    command: `${cliExecutable()} ${args.join(' ')}`,
    raw: envelope,
  };
}

/** 可选的深层接入：在编辑器会话里执行 eda.* API（需 GUI 会话，CI 默认不依赖）。 */
export function invoke(sessionId, code, options = {}) {
  const args = ['invoke', '--session', String(sessionId), '--code', code];
  if (options.timeout) args.push('--timeout', String(options.timeout));
  return runCli(args, { timeout: (options.timeout ?? 60000) + 10000 });
}