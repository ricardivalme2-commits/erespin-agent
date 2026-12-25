#!/usr/bin/env node
import { writeReportFiles } from './core/report-files.mjs';
import { writeFileSync, mkdirSync, readFileSync, existsSync, lstatSync } from 'node:fs';
import { resolve, dirname, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runReSpin } from './agent.mjs';
import { loadProject, listProjectFiles } from './core/records.mjs';
import { buildGraph, projectSummary } from './core/graph.mjs';
import { doctor, cliVersion, formatValidate } from './eda/cli.mjs';
import { describeModel } from './llm/client.mjs';
import { loadProfiles } from './core/pinmap.mjs';
import { buildMaterialList, buildPowerTree, renderMaterialListMarkdown, renderPowerTreeMarkdown } from './core/export.mjs';
import { resultDiagnostics, exceptionDiagnostic } from './diagnostics.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const cliDir = dirname(fileURLToPath(import.meta.url));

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

/** Windows 下路径大小写不敏感，比较前统一。 */
function compareKey(p) {
  const abs = resolve(p);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

/** 布尔开关：--flag 视为 true；--flag false/0/no/off 视为 false；其余非空值视为 true。 */
function boolFlag(value) {
  if (value === undefined || value === null) return undefined;
  if (value === true || value === false) return value;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

/** 自动布线开关：--autoroute 为全部网络；--autoroute 3V3,GND 为指定网络；--autoroute false 关闭。 */
function parseAutorouteFlag(value) {
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  const s = String(value).trim();
  const low = s.toLowerCase();
  if (s === '' || ['false', '0', 'no', 'off'].includes(low)) return false;
  if (low === 'true') return true;
  return s;
}

/** 需要取值的字符串选项：缺值（--opt 后没有内容）返回 null，由调用方明确报错而非把 true 传给 path.resolve。 */
function valueFlag(f, key) {
  const v = f[key];
  if (v === undefined) return undefined;
  if (v === true || typeof v !== 'string' || v.trim() === '') return null;
  return v;
}

/** 报告路径：X.json → X.md；X.md → X.json；没有后缀时为 X（JSON）与 X.md（Markdown）。 */
function deriveReportPaths(raw) {
  const abs = resolve(raw);
  if (/\.json$/i.test(abs)) return { jsonPath: abs, mdPath: abs.replace(/\.json$/i, '.md') };
  if (/\.md$/i.test(abs)) return { jsonPath: abs.replace(/\.md$/i, '.json'), mdPath: abs };
  return { jsonPath: abs, mdPath: `${abs}.md` };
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
    if (!argv[1]) {
      process.stderr.write('错误：validate 需要指定记录流文件路径（例如 node src/cli.mjs validate fixtures/baseline/sch/Main/P1.esch2）\n');
      process.exitCode = 1;
      return;
    }
    const target = resolve(argv[1]);
    const result = formatValidate(target);
    printJson(result);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (cmd === 'apply') {
    const f = flags(argv.slice(1));
    if (boolFlag(f.offline)) {
      process.env.ERESPIN_OFFLINE = '1';
      process.env.ERESPIN_IGNORE_DOTENV = '1';
      process.env.ERESPIN_PROVIDER = 'replay';
      if (!f['plan-file'] && !process.env.ERESPIN_REPLAY_FILE)
        throw new Error('--offline 需要 --plan-file 或 ERESPIN_REPLAY_FILE，不会请求在线模型');
    }
    const allowed = valueFlag(f,'allow');
    if (allowed === null) throw new Error('--allow 需要指定位号或 位号=目标型号');
    const projectDir = resolve(f._[0] || 'fixtures/baseline');
    const request = f._[1] || '把主控换成国产替代型号';
    const outFlag = valueFlag(f, 'out');
    if (outFlag === null) {
      process.stderr.write('错误：--out 需要指定输出目录（例如 out/respin）\n');
      process.exitCode = 1;
      return;
    }
    const outDir = resolve(outFlag ?? join(cliDir, '../out/respin'));
    let reportPaths = null;
    if (f.report !== undefined) {
      if (f.report === true || String(f.report).trim() === '') {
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
      // 输出工程是输入工程的克隆：报告（含派生的 .md）不得与其中的文件重名，否则会覆盖工程文件。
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
    const replace = Boolean(boolFlag(f['replace-output']));
    if (reportPaths) {
      const conflict = Object.values(reportPaths).find(p => existsSync(p) && (!replace || !lstatSync(p).isFile()));
      if (conflict) {
        const message = `报告路径已存在，未执行改版，原报告保留 ${conflict}`;
        printJson({ passed:false, stage:'preflight', reasons:[message], transaction:{committed:false},
          diagnostics:[{ code:'REPORT_EXISTS',stage:'preflight',message,action:'换用新报告名或显式 --replace-output 备份后替换。'}] });
        process.exitCode = 1;
        return;
      }
    }
    let planFile = null;
    const planFlag = valueFlag(f, 'plan-file');
    if (planFlag === null) {
      process.stderr.write('错误：--plan-file 需要指定 ChangePlan JSON 文件路径（例如 out/plan.json）\n');
      process.exitCode = 1;
      return;
    }
    if (planFlag !== undefined) planFile = resolve(planFlag);
    const lockFlag = valueFlag(f, 'lock');
    if (lockFlag === null) {
      process.stderr.write('错误：--lock 需要逗号分隔的位号，例如 U1,U2\n');
      process.exitCode = 1;
      return;
    }
    let autorouteMaxMs;
    if (f['autoroute-max-ms'] !== undefined) {
      const raw = f['autoroute-max-ms'];
      autorouteMaxMs = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(autorouteMaxMs) || autorouteMaxMs <= 0) {
        process.stderr.write(`错误：--autoroute-max-ms 需要正数毫秒值，实际为 ${String(raw)}\n`);
        process.exitCode = 1;
        return;
      }
    }
    const result = await runReSpin({
      projectDir,
      request,
      outDir,
      planFile,
      allowedChanges: allowed?.split(',') ?? [],
      lockedDesignators: lockFlag?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
      dryRun: Boolean(boolFlag(f['dry-run'])),
      replaceOutput: replace,
      requireEdaChecks: Boolean(boolFlag(f['require-eda-checks'])),
      editorCheck: boolFlag(f['editor-check']),
      rebindLibrary: boolFlag(f['rebind-library']),
      autoroute: parseAutorouteFlag(f.autoroute),
      swapFootprint: Boolean(boolFlag(f['swap-footprint'])),
      fixDrc: Boolean(boolFlag(f['fix-drc'])),
      autorouteMaxMs,
    });
    const preserveReports = reportPaths && !result.transaction?.committed && Object.values(reportPaths).some(existsSync);
    const reportBackups = reportPaths && !preserveReports
      ? writeReportFiles(reportPaths, result.report, result.markdown, replace) : [];
    printJson({
      passed: result.passed,
      reportBackups,
      previousReportsPreserved: Boolean(preserveReports),
      stage: result.stage,
      scope: result.report?.scope ?? null,
      completion: result.report?.completion ?? null,
      proposedPlan: result.stage === 'dry-run' || result.stage === 'adjudicate' ? result.report.plan : undefined,
      libraryRebindRequired: result.report?.libraryRebindRequired ?? null,
      transaction: result.transaction ?? null,
      reasons: result.reasons,
      diagnostics: resultDiagnostics(result),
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
        editorDrc: result.report.verification.editorDrc,
      } : null,
      model: result.model ?? null,
      libraryRebind: result.report?.libraryRebind ?? null,
      postStages: result.postStages ?? [],
    });
    if (!result.passed) process.exitCode = 1;
    return;
  }
  if (cmd === 'export') {
    const f = flags(argv.slice(1));
    const projectDir = resolve(f._[0] || 'fixtures/baseline');
    const outFlag = valueFlag(f, 'out');
    if (outFlag === null) {
      process.stderr.write('错误：--out 需要指定输出目录（例如 out/export）\n');
      process.exitCode = 1;
      return;
    }
    const outDir = resolve(outFlag ?? join(cliDir, '../out/export'));
    if (isInside(projectDir, outDir)) {
      process.stderr.write(`拒绝写入：--out ${outDir} 位于输入工程目录内，会写入工程目录；请改用工程目录之外的输出目录\n`);
      process.exitCode = 1;
      return;
    }
    const files = loadProject(projectDir);
    const graph = buildGraph(files);
    const profiles = loadProfiles();
    const materialList = buildMaterialList(graph, profiles);
    const powerTree = buildPowerTree(graph, profiles, materialList);
    mkdirSync(outDir, { recursive: true });
    const paths = {
      materialListJson: join(outDir, 'material-list.json'),
      materialListMd: join(outDir, 'material-list.md'),
      powerTreeJson: join(outDir, 'power-tree.json'),
      powerTreeMd: join(outDir, 'power-tree.md'),
    };
    writeFileSync(paths.materialListJson, JSON.stringify(materialList, null, 2), 'utf8');
    writeFileSync(paths.materialListMd, renderMaterialListMarkdown(materialList), 'utf8');
    writeFileSync(paths.powerTreeJson, JSON.stringify(powerTree, null, 2), 'utf8');
    writeFileSync(paths.powerTreeMd, renderPowerTreeMarkdown(powerTree), 'utf8');
    printJson({
      outDir,
      paths,
      materialList: materialList.summary,
      powerTree: powerTree.summary,
      warnings: powerTree.warnings,
    });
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
  process.stdout.write(`ReSpin — 嘉立创EDA .eprj3 记录级改版工具

用法：
  node src/cli.mjs doctor                          检查 EDA CLI / 模型配置
  node src/cli.mjs analyze <工程目录>               输出工程语义摘要
  node src/cli.mjs validate <记录流文件>            调用官方 format validate
  node src/cli.mjs export <工程目录> [--out <目录>]  导出材料清单与电源树草稿（JSON + Markdown，不调用编辑器）
      --out <目录>         输出目录（默认 out/export；拒绝写入输入工程目录内）
  node src/cli.mjs apply <工程目录> "<改版诉求>" [选项]
      --plan-file <json>   使用给定的 ChangePlan（无需模型 API，用于可复现验证）
      --allow <U1=型号,U2=型号> 明确允许的目标，省略型号表示授权该位号的档案内选择
      --offline            禁用在线模型与 EDA，使用 --plan-file 或回放文件
      --lock <U1,U2>       锁定指定器件位号
      --out <目录>         改版后工程输出目录
      --replace-output     允许替换已有输出；原目录保留为时间戳备份
      --require-eda-checks 要求库重绑、官方格式及编辑器 ERC/DRC 完整执行，否则返回失败
      --report <路径>      输出 ECO 报告（JSON + 同名 Markdown）
      --dry-run            不提交工程；显式指定的报告仍会写入
      --editor-check       额外调用本机嘉立创EDA运行 ERC/DRC，对比改版前后新增违规项
      --rebind-library     提交后调用本机嘉立创EDA库检索，把目标器件文档写入输出并切换器件库引用
      --swap-footprint     提交后尝试把 PCB 器件 Footprint 引用切到目标封装文档；需配合 --editor-check，DRC 新增阻断即回滚
      --fix-drc            提交后调用编辑器原生 importChanges 尝试修复网表同步类存量告警；需配合 --editor-check，无变化/变差则保持原输出
      --autoroute [nets]   提交后调用编辑器原生自动布线（可只布逗号分隔的网络，如 3V3,GND）；轮询到 completed 才保存，超时/失败/新增阻断不回写
      --autoroute-max-ms N 自动布线作业轮询上限（默认 180000）
  node src/cli.mjs case <1-12|all>                运行内置测试案例
  npm test                                      运行全部测试案例
`);
}

main().catch((err) => {
  const diagnostic = exceptionDiagnostic(err);
  if (argv.includes('--json-errors') && process.env.ERESPIN_DEBUG === '1') diagnostic.stack = err.stack;
  process.stderr.write(argv.includes('--json-errors') ? `${JSON.stringify(diagnostic)}\n` :
    `${diagnostic.code} [${diagnostic.stage}] ${diagnostic.message}\n处理建议：${diagnostic.action}\n`);
  if (!argv.includes('--json-errors') && process.env.ERESPIN_DEBUG === '1') process.stderr.write(`${err.stack}\n`);
  process.exitCode = 1;
});
