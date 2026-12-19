#!/usr/bin/env node
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname, join, relative, isAbsolute } from 'node:path';
import { runReSpin } from './agent.mjs';
import { loadProject, listProjectFiles } from './core/records.mjs';
import { buildGraph, projectSummary } from './core/graph.mjs';
import { doctor, cliVersion, formatValidate } from './eda/cli.mjs';
import { describeModel } from './llm/client.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];

function flags(list) {
  const out = { _: [] };
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = list[i + 1];
      if (next && !next.startsWith('--')) { out[key] = next; i += 1; }
      else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function isInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** 路径比较键：Windows 下大小写不敏感，避免同路径不同大小写绕过冲突检查。 */
function compareKey(p) {
  const abs = resolve(p);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

/** 报告路径派生：X.json → X.md；无 .json 后缀时写 X（JSON）与 X.md（Markdown），避免 JSON 被 Markdown 自覆盖。 */
function deriveReportPaths(raw) {
  const jsonPath = resolve(raw);
  const mdPath = /\.json$/i.test(jsonPath) ? jsonPath.replace(/\.json$/i, '.md') : `${jsonPath}.md`;
  return { jsonPath, mdPath };
}

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') {
    printUsage();
    return;
  }
  if (cmd === 'doctor') {
    const d = doctor();
    printJson({
      cliVersion: cliVersion(),
      cliExecutable: process.env.LCEDA_CLI || 'lceda-pro',
      editorConnected: d.ok,
      endpoint: d.value,
      model: describeModel(),
      node: process.version,
    });
    return;
  }
  if (cmd === 'analyze') {
    const root = resolve(argv[1] || 'fixtures/baseline');
    const files = loadProject(root);
    printJson(projectSummary(buildGraph(files)));
    return;
  }
  if (cmd === 'validate') {
    const target = resolve(argv[1]);
    const result = formatValidate(target);
    printJson(result);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'apply') {
    const f = flags(argv.slice(1));
    const projectDir = resolve(f._[0] || 'fixtures/baseline');
    const request = f._[1] || '把主控换成国产替代型号';
    const outDir = resolve(f.out || join(import.meta.dirname, '../out/respin'));
    let reportPaths = null;
    if (f.report !== undefined) {
      if (f.report === true) {
        process.stderr.write('错误：--report 需要指定文件路径（例如 out/respin-report.json）\n');
        process.exitCode = 1;
        return;
      }
      reportPaths = deriveReportPaths(f.report);
      for (const p of [reportPaths.jsonPath, reportPaths.mdPath]) {
        if (isInside(projectDir, p)) {
          process.stderr.write(`拒绝写入报告：${p} 位于输入工程目录内，可能覆盖原工程文件；请改用工程目录之外的 --report 路径\n`);
          process.exitCode = 1;
          return;
        }
      }
      // 输出工程由输入工程完整克隆而来：报告路径（含派生的 .md）不得与输出工程内任何文件冲突，
      // 否则会把工程索引（.eprj3）或记录流覆盖成 ECO 报告。
      const outputFiles = new Map();
      for (const rel of listProjectFiles(projectDir)) outputFiles.set(compareKey(resolve(outDir, rel)), rel);
      for (const p of [reportPaths.jsonPath, reportPaths.mdPath]) {
        const hit = outputFiles.get(compareKey(p));
        if (hit) {
          process.stderr.write(`拒绝写入报告：${p} 与输出工程文件 ${hit} 冲突（位于 --out ${outDir} 内），会覆盖输出工程内容；请改用输出工程目录之外的 --report 路径\n`);
          process.exitCode = 1;
          return;
        }
      }
    }
    const result = await runReSpin({
      projectDir,
      request,
      outDir,
      planFile: f['plan-file'] ? resolve(f['plan-file']) : null,
      dryRun: Boolean(f['dry-run']),
    });
    if (reportPaths) {
      mkdirSync(dirname(reportPaths.jsonPath), { recursive: true });
      mkdirSync(dirname(reportPaths.mdPath), { recursive: true });
      writeFileSync(reportPaths.jsonPath, JSON.stringify(result.report, null, 2), 'utf8');
      writeFileSync(reportPaths.mdPath, result.markdown, 'utf8');
    }
    printJson({
      passed: result.passed,
      stage: result.stage,
      scope: result.report?.scope ?? null,
      libraryRebindRequired: result.report?.libraryRebindRequired ?? null,
      transaction: result.transaction ?? null,
      reasons: result.reasons,
      warnings: result.warnings,
      changeCount: result.report?.changeCount ?? 0,
      verification: result.report?.verification ? {
        passed: result.report.verification.passed,
        cliValidation: result.report.verification.cliValidation,
        lockCheck: { passed: result.report.verification.lockCheck.passed, changedLines: result.report.verification.lockCheck.changedLines.length, violations: result.report.verification.lockCheck.violations },
        netlistCheck: result.report.verification.netlistCheck,
        padRemapCheck: result.report.verification.padRemapCheck,
        bomCheck: result.report.verification.bomCheck,
        residualReferenceCheck: result.report.verification.residualReferenceCheck,
      } : null,
      model: result.model ?? null,
    });
    if (!result.passed) process.exitCode = 1;
    return;
  }
  if (cmd === 'case') {
    const n = argv[1] || 'all';
    const { runCases } = await import('../tests/run-all.mjs');
    const ok = await runCases(n);
    if (!ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'plan-from-file') {
    printJson(JSON.parse(readFileSync(resolve(argv[1]), 'utf8')));
    return;
  }
  printUsage();
  process.exitCode = 1;
}

function printUsage() {
  process.stdout.write(`ReSpin Agent — 嘉立创EDA .eprj3 精准增量改版 Agent
#嘉立创EDA AI生态热身赛

用法：
  node src/cli.mjs doctor                          检查 EDA CLI / 模型配置
  node src/cli.mjs analyze <工程目录>               输出工程语义摘要
  node src/cli.mjs validate <记录流文件>            调用官方 format validate
  node src/cli.mjs apply <工程目录> "<改版诉求>" [选项]
      --plan-file <json>   使用给定的 ChangePlan（无需模型 API，用于可复现验证）
      --out <目录>         改版后工程输出目录
      --report <路径>      输出 ECO 报告（JSON + 同名 Markdown）
      --dry-run            只预览，不落盘
  node src/cli.mjs case 1|2|3|4|all              运行内置测试案例
  npm test                                      运行全部测试案例
`);
}

main().catch((err) => {
  process.stderr.write(`${err.stack || err.message}\n`);
  process.exitCode = 1;
});