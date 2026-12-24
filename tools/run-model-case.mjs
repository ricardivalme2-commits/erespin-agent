import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// 单诉求对照和测试集共用同一 CLI 调用方式。
export function runModelCase({ root, model, project, request, outputDir, reportPath, lock }) {
  const args = [join(root, 'src/cli.mjs'), 'apply', project, request, '--out', outputDir, '--report', reportPath];
  if (lock?.length) args.push('--lock', lock.join(','));
  const child = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    timeout: model.runTimeoutMs ?? 600000, env: { ...process.env, ERESPIN_PROVIDER: 'openai',
      ERESPIN_BASE_URL: model.baseURL, ERESPIN_MODEL: model.model, ERESPIN_API_KEY: process.env[model.keyEnv],
      ERESPIN_TEMPERATURE: String(model.temperature ?? 0) } });
  let cli = null, report = null;
  try { cli = JSON.parse(child.stdout); } catch { /* 进程未返回完整 JSON */ }
  try { if (existsSync(reportPath)) report = JSON.parse(readFileSync(reportPath, 'utf8')); } catch { /* 报告不可解析 */ }
  return { child, cli, report };
}
