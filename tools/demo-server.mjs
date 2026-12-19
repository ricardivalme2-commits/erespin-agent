#!/usr/bin/env node
/**
 * ReSpin Agent · 演示录制服务端（零第三方依赖）
 *
 * 设计约束（赛事真实性要求）：
 *  - /api/run 的每一行输出都来自「录制当下」本机实时执行的真实命令，或实时读取的真实文件；
 *    服务端不预置、不缓存、不回放任何运行结果。
 *  - 前端只能传镜头编号，不能传命令；命令白名单写死在本文件。
 *  - 仅监听 127.0.0.1，不对外暴露，不上传任何数据。
 *  - 输出统一做密钥脱敏；任何含 API Key 的画面都不会出现。
 *
 * 启动：node tools/demo-server.mjs   →   http://127.0.0.1:8787
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.DEMO_PORT || 8787);
const NODE = process.execPath;
const TOPIC = '#嘉立创EDA AI生态热身赛';
const ACCESS_TOKEN = randomBytes(16).toString('hex');
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

function requestAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) return false;
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(String(origin).toLowerCase())) return false;
  return true;
}

/** 从 .env 读取真实 Key，仅用于脱敏，绝不输出。 */
const SECRET = (() => {
  try {
    const p = join(ROOT, '.env');
    if (!existsSync(p)) return '';
    const m = readFileSync(p, 'utf8').match(/^[ \t]*ERESPIN_API_KEY[ \t]*=[ \t]*(.+)$/m);
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch { return ''; }
})();

function redact(text) {
  let s = String(text);
  if (SECRET) s = s.split(SECRET).join('[REDACTED]');
  return s.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]');
}

function inside(p) {
  const full = resolve(ROOT, p);
  if (full !== ROOT && !full.startsWith(ROOT + sep)) throw new Error(`路径越界：${p}`);
  return full;
}

function treeText(dir, prefix = '') {
  const lines = [];
  let entries = [];
  try { entries = readdirSync(inside(dir)).sort(); } catch { return `${dir}/ (不可读)`; }
  for (const name of entries) {
    const rel = join(dir, name);
    const isDir = statSync(inside(rel)).isDirectory();
    lines.push(`${prefix}${isDir ? '📁 ' : '   '}${name}`);
    if (isDir) lines.push(treeText(rel, prefix + '  '));
  }
  return lines.join('\n');
}

function fileText(path, { lines = 0, fromMatch = '' } = {}) {
  const all = readFileSync(inside(path), 'utf8').split(/\r?\n/);
  let start = 0;
  if (fromMatch) {
    const i = all.findIndex((l) => l.includes(fromMatch));
    if (i >= 0) start = i;
  }
  const picked = lines > 0 ? all.slice(start, start + lines) : all.slice(start);
  return picked.join('\n');
}

function reportText(path) {
  const d = JSON.parse(readFileSync(inside(path), 'utf8'));
  const v = d.verification || {};
  return [
    `读取本次运行刚生成的报告：${path}`,
    `passed            = ${d.passed}`,
    `stage             = ${d.stage ?? '-'}`,
    `changeCount       = ${d.changeCount}`,
    `llm.provider      = ${d.llm?.provider ?? '-'}`,
    `llm.model         = ${d.llm?.model ?? '-'}`,
    `llm.simulated     = ${d.llm?.simulated ?? '-'}`,
    `llm.latencyMs     = ${d.llm?.latencyMs ?? '-'}`,
    `llm.error         = ${d.llm?.error ?? '(无)'}`,
    `verification      = ${v.passed ?? '-'}`,
    `format validate   = ${(v.cliValidation || []).map((x) => `${x.file}: ok=${x.ok} errors=${x.errorCount}${x.skipped ? ' (SKIPPED)' : ''}`).join(' | ') || '-'}`,
    `lock violations   = ${v.lockCheck?.violations?.length ?? '-'}`,
    `bom               = ${JSON.stringify(v.bomCheck ?? null)}`,
  ].join('\n');
}

/** 9 镜定义：与 docs/demo-script.md、docs/teleprompter.html 保持一致。 */
const SCENES = [
  {
    title: '作品与仓库', range: '0:00–0:20', seconds: 20,
    visual: '统一话题、真实提交记录、README 顶部',
    narration: '这是 ReSpin Agent，参加 #嘉立创EDA AI生态热身赛 的 AI Agent 赛道，做的是硬件工程的精准增量改版。仓库从立项起按模块分批真实提交，CI 全程通过。',
    note: '以下所有终端输出均由本机实时执行产生，不是预录或回放。',
    steps: [
      { kind: 'info', label: '作品信息', lines: [TOPIC, '作品：ReSpin Agent — .eprj3 精准增量改版 Agent', '赛道：AI Agent 赛道', '仓库：https://github.com/ricardivalme2-commits/erespin-agent'] },
      { kind: 'exec', label: 'git log --oneline -10', argv: ['git', 'log', '--oneline', '-10'], allowNonZero: true },
      { kind: 'file', label: 'README.md（前 8 行，真实文件）', path: 'README.md', lines: 8 },
    ],
  },
  {
    title: '痛点：为什么不能让 AI 重画整板', range: '0:20–0:45', seconds: 25,
    visual: '基线工程目录树与 .eprj3 记录流原文',
    narration: '换主控、断供替代、降本换型时，板框、叠层、网络、器件位置、布线和 BOM 都是已经验证过的资产。让 AI 重新生成整块板，这些约束会被整体冲掉；让模型直接改工程文件，又会出现虚构器件和编造引脚。',
    note: '画面中不会出现 .env 或任何 API Key。',
    steps: [
      { kind: 'tree', label: 'fixtures/baseline/ 真实目录', path: 'fixtures/baseline' },
      { kind: 'file', label: 'sch/Main/P1.esch2（前 5 行，真实记录流）', path: 'fixtures/baseline/sch/Main/P1.esch2', lines: 5 },
      { kind: 'info', label: '问题定义', lines: ['AI 重生成整板 → 冲掉已验证约束', 'AI 直接改 .eprj3 → 虚构器件、编错引脚、网表/BOM 每次不同', '目标：AI 只提议，写板权交给可验证的确定性内核'] },
    ],
  },
  {
    title: '工程解析：把 .eprj3 变成语义图', range: '0:45–1:05', seconds: 20,
    visual: '真实运行 analyze 的输出',
    narration: '先把工程解析成结构化语义图：97 条记录、6 个器件、15 个网络，两份记录流。交给模型的只有这个摘要，不是整份工程文件。',
    note: '',
    steps: [
      { kind: 'exec', label: 'node src/cli.mjs analyze fixtures/baseline', argv: [NODE, 'src/cli.mjs', 'analyze', 'fixtures/baseline'] },
    ],
  },
  {
    title: '架构：模型只有提议权', range: '1:05–1:25', seconds: 20,
    visual: '四层架构说明（静态说明卡）',
    narration: '模型只有提议权，只输出结构化 ChangePlan；裁决、写入、闭环复验全部由确定性内核完成。模型永远接触不到写文件的代码路径。任何一处字节改动都必须在 ECO 清单里有对应授权，否则判违规并回滚。',
    note: '本镜为架构说明，不含命令输出；后续镜头均为实时执行。',
    steps: [
      { kind: 'info', label: '四层架构', lines: ['① 模型提议：严格 Schema 的 ChangePlan，禁止整板重生成', '② 确定性裁决：器件档案核验替代关系 / 封装 / 引脚信号', '③ 记录级写入：只改型号、料号、立创编号、值、PAD_NET 焊盘号', '④ 闭环复验：官方 format validate + 约束锁定 + 网表 + BOM', '任一步失败 → 删除临时副本回滚，原工程 SHA-256 不变'] },
      { kind: 'file', label: 'README.md 第 1 节（真实文件节选）', path: 'README.md', fromMatch: '## 1.', lines: 22 },
    ],
  },
  {
    title: '核心操作：换主控并闭环复验', range: '1:25–2:05', seconds: 40,
    visual: '真实执行 apply，展示 passed 与 verification',
    narration: '这是真实输入、真实执行。可以看到改版成功：8 行授权改动全部登记，两份记录流都通过官方 format validate 且 0 error，约束锁定 0 违规，完整焊盘-网络映射零差异，BOM 双端联动到 C8734。',
    note: '--plan-file 传入的是改版输入，不是运行结果；裁决、写入、校验、复验全部实时执行。本镜未调用模型：输出末尾的 model 字段只是当前环境配置（describeModel），不是本次调用记录；真实模型调用在镜头 8，报告里的 llm 字段才是调用凭据。',
    steps: [
      { kind: 'exec', label: 'node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6" --plan-file fixtures/scenarios/plan-mcu-swap.json --out out/respin --report out/respin-report.json', argv: [NODE, 'src/cli.mjs', 'apply', 'fixtures/baseline', '把主控 U1 换成 STM32F103C8T6', '--plan-file', 'fixtures/scenarios/plan-mcu-swap.json', '--out', 'out/respin', '--report', 'out/respin-report.json'] },
    ],
  },
  {
    title: '可核验结果：逐行比对只动了 8 行', range: '2:05–2:30', seconds: 25,
    visual: '真实 ECO 报告与 diff --stat',
    narration: '逐行对比：2 个文件、8 行插入 8 行删除，只动了型号、厂商料号、立创编号、值和 PCB 属性。位号、坐标、板框、走线一条没动，原工程哈希不变，输出是独立完整的新工程。',
    note: 'git diff --no-index 有差异时退出码为 1，属正常，不是报错。',
    steps: [
      { kind: 'file', label: 'out/respin-report.md（本次运行生成，前 28 行）', path: 'out/respin-report.md', lines: 28 },
      { kind: 'exec', label: 'git diff --no-index --stat fixtures/baseline out/respin', argv: ['git', 'diff', '--no-index', '--stat', 'fixtures/baseline', 'out/respin'], allowNonZero: true },
    ],
  },
  {
    title: '条件变化与异常处理', range: '2:30–2:55', seconds: 25,
    visual: '真实运行 case 3 与 case 4',
    narration: '换一颗模型虚构的芯片，裁决层直接拒绝、零写入；改动被用户锁定的器件，复验不通过就事务回滚并保留完整失败证据。换成与原型 Pin-to-Pin 的 GD32 时，0 处焊盘重映射；焊盘重映射机制由明确标注为测试专用的合成器件 DEMO_REMAP_MCU 验证，焊盘 30 到 42、31 到 43 由确定性档案裁决，网络名集合与完整焊盘映射仍保持一致且再次通过官方校验。',
    note: 'case 4 在 .env 存在时会发起一次真实模型调用，约 4–6 秒，属正常。',
    steps: [
      { kind: 'exec', label: 'node src/cli.mjs case 3', argv: [NODE, 'src/cli.mjs', 'case', '3'] },
      { kind: 'exec', label: 'node src/cli.mjs case 4', argv: [NODE, 'src/cli.mjs', 'case', '4'] },
    ],
  },
  {
    title: '真实模型调用（非回放）', range: '2:55–3:20', seconds: 25,
    visual: '不带 --plan-file 实时调用模型，展示报告 llm 字段',
    narration: '不带 --plan-file 时由模型实时提议，裁决与复验流程完全不变。报告里记录 provider、model、版本、耗时和 simulated 等于 false，这是真实 API 调用，不是回放。已实测通过 DeepSeek deepseek-flash，也就是 DeepSeek-V4.1-Flash-1017。',
    note: '若模型输出波动导致失败，必须如实保留本镜并解说「安全终止、零写入、错误留证」，不得剪切重录伪装成一次通过。',
    steps: [
      { kind: 'exec', label: 'node src/cli.mjs apply fixtures/baseline "把主控 U1 换成 STM32F103C8T6，保留全部已验证约束" --out out/live --report out/live-report.json', argv: [NODE, 'src/cli.mjs', 'apply', 'fixtures/baseline', '把主控 U1 换成 STM32F103C8T6，保留全部已验证约束', '--out', 'out/live', '--report', 'out/live-report.json'] },
      { kind: 'report', label: 'out/live-report.json（本次运行生成的关键字段）', path: 'out/live-report.json' },
    ],
  },
  {
    title: '完成情况、现有限制与复现方法', range: '3:20–3:50', seconds: 30,
    visual: 'npm test 等价命令、目标验收表、CI 配置',
    narration: '对照立项目标逐项说明已实现功能。现有限制如实讲：只处理档案内、已验证替代关系、同封装的换型；不重新布局布线、不生成 Gerber；ERC 和 DRC 需要 GUI 会话。复现只需 Node 20 以上和嘉立创EDA专业版，npm test 一键跑完四个案例，零第三方依赖，仓库地址在简介里。',
    note: '收尾：视频简介与 README 都保留 ' + TOPIC + '。案例 4 同时包含「录制回放单元自测」与「真实模型调用」两行输出，回放已明确标注 simulated、仅用于离线自测且不计入厂商实测，紧接着那行才是真实调用结果。',
    steps: [
      { kind: 'exec', label: 'node tests/run-all.mjs  （= npm test）', argv: [NODE, 'tests/run-all.mjs'] },
      { kind: 'file', label: 'ACCEPTANCE.md（前 22 行，真实文件）', path: 'ACCEPTANCE.md', lines: 22 },
      { kind: 'info', label: '现有限制与复现', lines: ['限制：仅档案内 / 已验证替代关系 / 同封装换型；不重新布局布线；不生成 Gerber；ERC/DRC 需 GUI 会话', '复现：git clone → npm test（Node 20+，零第三方依赖；官方校验需本机嘉立创EDA专业版）', TOPIC] },
    ],
  },
];

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function sendLines(res, label, text, kind = 'out') {
  sse(res, kind, { text: redact(`\n── ${label} ──\n`) });
  for (const chunk of String(text).match(/[\s\S]{1,1200}/g) || []) {
    sse(res, kind, { text: redact(chunk) });
  }
  sse(res, kind, { text: '\n' });
}

function runExec(step, res) {
  return new Promise((done) => {
    const [bin, ...args] = step.argv;
    let child;
    try {
      child = spawn(bin, args, { cwd: ROOT, env: { ...process.env }, windowsHide: true });
    } catch (err) {
      sse(res, 'err', { text: redact(`命令启动失败：${err.message}\n`) });
      return done({ label: step.label, exitCode: -1, ok: false, allowNonZero: false });
    }
    child.stdout.on('data', (d) => sse(res, 'out', { text: redact(d.toString('utf8')) }));
    child.stderr.on('data', (d) => sse(res, 'err', { text: redact(d.toString('utf8')) }));
    child.on('error', (err) => sse(res, 'err', { text: redact(`进程错误：${err.message}\n`) }));
    child.on('close', (code) => done({ label: step.label, exitCode: code, ok: code === 0, allowNonZero: Boolean(step.allowNonZero) }));
  });
}

async function runScene(index, res) {
  const scene = SCENES[index];
  if (!scene) { sse(res, 'error', { message: '镜头编号无效' }); return res.end(); }
  sse(res, 'meta', { scene: index + 1, total: SCENES.length, title: scene.title });
  const started = Date.now();
  let allOk = true;
  for (let i = 0; i < scene.steps.length; i += 1) {
    const step = scene.steps[i];
    sse(res, 'step', { index: i, label: step.label, kind: step.kind, total: scene.steps.length });
    let result = { exitCode: 0, ok: true, allowNonZero: false };
    try {
      if (step.kind === 'exec') {
        result = await runExec(step, res);
      } else if (step.kind === 'file') {
        sendLines(res, step.label, fileText(step.path, step));
      } else if (step.kind === 'tree') {
        sendLines(res, step.label, treeText(step.path));
      } else if (step.kind === 'info') {
        sendLines(res, step.label, step.lines.join('\n'));
      } else if (step.kind === 'report') {
        sendLines(res, step.label, reportText(step.path));
      }
    } catch (err) {
      sse(res, 'err', { text: redact(`读取失败：${err.message}\n`) });
      result = { exitCode: -1, ok: false, allowNonZero: false };
    }
    if (!result.ok && !result.allowNonZero) allOk = false;
    sse(res, 'stepEnd', { index: i, exitCode: result.exitCode, ok: result.ok || Boolean(result.allowNonZero) });
  }
  sse(res, 'done', { ok: allOk, durationMs: Date.now() - started, scene: index + 1 });
  res.end();
}

function cleanOldCopies() {
  const out = join(ROOT, 'out');
  if (!existsSync(out)) return 0;
  let n = 0;
  for (const name of readdirSync(out)) {
    if (name.includes('.erespin-old-')) {
      try { rmSync(join(out, name), { recursive: true, force: true }); n += 1; } catch { /* 忽略占用中的副本 */ }
    }
  }
  return n;
}

const server = createServer((req, res) => {
  if (!requestAllowed(req)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('403: only local same-origin requests are allowed');
  }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (['/', '/index.html', '/docs/auto-demo.html', '/auto-demo.html'].includes(url.pathname)) {
    const html = readFileSync(inside('docs/auto-demo.html'));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(html);
  }
  if (url.pathname === '/api/scenes') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ topic: TOPIC, scenes: SCENES.map(({ steps, ...s }) => s), root: ROOT, node: process.version, token: ACCESS_TOKEN }));
  }
  if (url.pathname === '/api/run') {
    if (url.searchParams.get('token') !== ACCESS_TOKEN) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'invalid token' }));
    }
    const index = Number(url.searchParams.get('scene') || 0) - 1;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\n');
    runScene(index, res).catch((err) => { sse(res, 'error', { message: redact(err.message) }); res.end(); });
    return;
  }
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, root: ROOT, node: process.version, scenes: SCENES.length, secretConfigured: Boolean(SECRET) }));
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('404');
});

const removed = cleanOldCopies();
server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write([
    '',
    `ReSpin Agent · 自动演示服务端  ${TOPIC}`,
    `  地址      http://127.0.0.1:${PORT}`,
    `  工程目录  ${ROOT}`,
    `  镜头      ${SCENES.length} 个，全部实时执行真实命令 / 读取真实文件`,
    `  密钥脱敏  ${SECRET ? '已启用（Key 不会出现在画面）' : '未配置 .env（镜头 8 真实模型调用会失败）'}`,
    `  清理      移除 ${removed} 个事务旧副本`,
    '',
    '  用 Edge/Chrome 打开上面的地址 → 点「开始自动演示」→ 开始录屏。',
    '  按 Ctrl+C 结束服务。',
    '',
  ].join('\n'));
});
