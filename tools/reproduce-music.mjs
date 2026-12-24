#!/usr/bin/env node
// 复现公开 MusicPlayer 工程的 U4 换型。默认执行完整 EDA 增量检查。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const prepareOnly = args.includes('--prepare-only');
const outArg = args.find((v) => !v.startsWith('--'));
const out = resolve(outArg || join(root, 'out', `music-reproduction-${Date.now()}`));
const url = 'https://github.com/iyangming/esp32-music-player.git';
const commit = 'dedf86c9390adb3f396346bea97fa5c5d0d9a530';
if (args.some((v) => v.startsWith('--') && v !== '--prepare-only') || args.filter((v) => !v.startsWith('--')).length > 1) {
  process.stderr.write('用法：node tools/reproduce-music.mjs [新目录] [--prepare-only]\n');
  process.exit(2);
}
if (existsSync(out)) { process.stderr.write(`输出目录已存在：${out}\n`); process.exit(2); }
mkdirSync(out, { recursive: true });
const source = join(out, 'source');
function run(command, argv, options = {}) {
  const r = spawnSync(command, argv, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
  if (r.error || r.status !== 0) throw new Error(`${command} 退出 ${r.status ?? '启动失败'}：${r.error?.message ?? r.stderr?.slice(-1500) ?? ''}`);
  return r.stdout;
}
try {
  run('git', ['clone', '--filter=blob:none', '--no-checkout', url, source]);
  run('git', ['-C', source, 'sparse-checkout', 'init', '--cone']);
  run('git', ['-C', source, 'sparse-checkout', 'set', 'MusicPlayer']);
  run('git', ['-C', source, 'checkout', '--detach', commit]);
  if (run('git', ['-C', source, 'rev-parse', 'HEAD']).trim() !== commit) throw new Error('工程版本与固定提交不一致');
  const project = join(source, 'MusicPlayer');
  if (!existsSync(join(project, 'MusicPlayer.eprj3'))) throw new Error('未找到工程入口');
  const provenance = { source: url, commit, project, plan: 'docs/evidence/review-music-live/plan.json', mode: prepareOnly ? 'prepare-only' : 'full' };
  writeFileSync(join(out, 'provenance.json'), JSON.stringify(provenance, null, 2));
  if (!prepareOnly) {
    const result = spawnSync(process.execPath, [join(root, 'src/cli.mjs'), 'apply', project,
      '将 U4 的 3.3V LDO 换成 LP5907MFX-3.3/NOPB', '--plan-file', join(root, provenance.plan),
      '--out', join(out, 'modified'), '--report', join(out, 'report.json'),
      '--editor-check', '--rebind-library', '--require-eda-checks'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    writeFileSync(join(out, 'console.json'), result.stdout ?? '');
    if (result.stderr) writeFileSync(join(out, 'stderr.log'), result.stderr);
    if (result.error || result.status !== 0) throw new Error(result.error?.message ?? `改版退出 ${result.status}，请查看 report.json 和 console.json`);
  }
  process.stdout.write(`完成：${out}\n`);
} catch (err) {
  process.stderr.write(`复现失败：${err.message}\n已保留目录供检查：${out}\n`);
  process.exitCode = 1;
}
