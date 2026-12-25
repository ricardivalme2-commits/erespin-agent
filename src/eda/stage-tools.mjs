import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { runCli } from './cli.mjs';
import { findProjectEntry, collectEditorDrc } from './drc.mjs';
import { loadProject, parseRecordStream, documentsOf } from '../core/records.mjs';
import { buildGraph } from '../core/graph.mjs';

/**
 * 提交后可选的后处理阶段（都需要本机嘉立创EDA 图形会话）：
 * - 自动布线：调用编辑器原生 startAutoRouting 作业并轮询到终态，完成后保存并核验磁盘与 DRC 增量；
 * - 换封装尝试：把 PCB 器件 Footprint 引用切到重绑写入的目标封装文档，DRC 新增阻断则自动回滚；
 * - 修复存量 DRC 尝试：调用编辑器原生 importChanges 同步网表，几何与 DRC 都变好才保留；
 * - DRC 存量分诊：把编辑器违规按「可随重绑消除 / 可尝试自动修复 / 必须人工处理」分类。
 * 所有阶段失败或出现新增违规时恢复快照，不改动已提交的输出。
 */

const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

function copyForEditor(root, dest) {
  cpSync(root, dest, {
    recursive: true,
    filter: (src) => {
      const rel = relative(root, src);
      if (!rel) return true;
      return !rel.split(sep).some((s) => s.startsWith('.erespin-') || s === 'node_modules');
    },
  });
}

function listAllFiles(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.erespin-') || name === 'node_modules') continue;
    const abs = join(dir, name);
    let st;
    try { st = statSync(abs); } catch { continue; }
    if (st.isDirectory()) listAllFiles(abs, base, out);
    else out.push(relative(base, abs).split(sep).join('/'));
  }
  return out;
}

function snapshotProject(root) {
  const snap = new Map();
  for (const rel of listAllFiles(root)) {
    try {
      const buf = readFileSync(join(root, rel));
      snap.set(rel, { buf, hash: createHash('sha256').update(buf).digest('hex').slice(0, 16) });
    } catch { /* 无法读取的文件跳过 */ }
  }
  return snap;
}

function restoreSnapshot(root, snap) {
  for (const [rel, s] of snap) {
    try { writeFileSync(join(root, rel), s.buf); } catch { /* 恢复失败留给报告 */ }
  }
}

function copyBackChanges(tempRoot, root) {
  const changed = [];
  for (const rel of listAllFiles(tempRoot)) {
    let next;
    try { next = readFileSync(join(tempRoot, rel)); } catch { continue; }
    let prev = null;
    try { prev = readFileSync(join(root, rel)); } catch { /* 新文件 */ }
    if (!prev || !prev.equals(next)) {
      writeFileSync(join(root, rel), next);
      changed.push(rel);
    }
  }
  return changed;
}

export function geometrySummary(graph) {
  const byType = {};
  for (const g of graph.geometry ?? []) byType[g.type] = (byType[g.type] ?? 0) + 1;
  return { total: graph.geometry?.length ?? 0, traces: byType.WIRE ?? byType.TRACK ?? 0, vias: byType.VIA ?? 0, polys: byType.POLY ?? 0, pads: byType.PAD ?? 0, lines: byType.LINE ?? byType.ARC ?? 0, byType };
}

function drcSummary(items) {
  const byType = {};
  for (const it of items ?? []) {
    const key = `${it.domain}:${it.type || '(none)'}${it.rule ? `/${it.rule}` : ''}`;
    byType[key] = (byType[key] ?? 0) + 1;
  }
  return { itemCount: items?.length ?? 0, byType };
}

const isWarn = (it) => ['warn', 'warning'].includes(String(it?.type ?? '').toLowerCase());
const isInvokeError = (it) => it?.type === 'invoke-error';

function diffBlocking(beforeItems, afterItems) {
  const clean = (list) => (list ?? []).filter((it) => !isInvokeError(it));
  const before = clean(beforeItems);
  const after = clean(afterItems);
  const { added, resolved } = (function diff() {
    // 与 drc.mjs 保持一致的多重集差：同签名按次数抵消。
    const remaining = new Map();
    for (const it of before) remaining.set(it.signature, (remaining.get(it.signature) ?? 0) + 1);
    const add = [];
    for (const it of after) {
      const n = remaining.get(it.signature) ?? 0;
      if (n > 0) remaining.set(it.signature, n - 1);
      else add.push(it);
    }
    const res = [];
    for (const [sig, n] of remaining) for (let i = 0; i < n; i += 1) res.push(before.find((it) => it.signature === sig));
    return { added: add, resolved: res };
  })();
  const addedBlocking = added.filter((it) => !isWarn(it));
  const addedWarnings = added.filter((it) => isWarn(it));
  return {
    ran: true,
    before: drcSummary(before),
    after: drcSummary(after),
    addedCount: addedBlocking.length,
    addedByType: drcSummary(addedBlocking).byType,
    addedSample: addedBlocking.slice(0, 10).map((it) => ({ domain: it.domain, type: it.type, rule: it.rule, page: it.page ?? null, signature: it.signature })),
    addedWarningCount: addedWarnings.length,
    addedWarningSample: addedWarnings.slice(0, 10).map((it) => ({ domain: it.domain, type: it.type, rule: it.rule, signature: it.signature })),
    resolvedCount: resolved.length,
    resolvedSample: resolved.slice(0, 10).map((it) => ({ domain: it?.domain ?? '', type: it?.type ?? '', rule: it?.rule ?? '', signature: it?.signature ?? '' })),
    passed: addedBlocking.length === 0,
  };
}

/** 在工程副本上打开编辑器会话；fn(sessionId, tempProject) 返回结果后关闭会话并清理副本。 */
function withEditorSession(projectRoot, fn) {
  const tempRoot = mkdtempSync(join(tmpdir(), 'erespin-stage-'));
  const tempProject = join(tempRoot, 'project');
  let sessionId = null;
  try {
    copyForEditor(projectRoot, tempProject);
    const entry = findProjectEntry(tempProject);
    if (!entry) return { ok: false, error: '复制后的工程缺少 .eprj3 入口文件' };
    const open = runCli(['open', '--path', entry, '--headless', 'true'], { timeout: 120000 });
    if (!open.ok || !open.value?.sessionId) {
      return { ok: false, error: `编辑器打开工程失败：${open.error?.message ?? '未返回会话 ID'}` };
    }
    sessionId = open.value.sessionId;
    const result = fn(sessionId, tempProject);
    return { ok: true, tempProject, ...result };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (sessionId) {
      try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* 会话已关闭 */ }
    }
    try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch { /* 留给系统清理 */ }
  }
}

function invokeCode(sessionId, code, timeout = 60000) {
  const r = runCli(['invoke', '--session', sessionId, '--timeout', String(timeout), '--code', code], { timeout: timeout + 15000 });
  if (!r.ok) return { ok: false, error: r.error?.message ?? 'invoke 失败', raw: r };
  return { ok: true, value: r.value, raw: r };
}

/* ------------------------------ 自动布线 ------------------------------ */

const OPEN_AND_START_ROUTING = (docUuid, props) => `const sleep=(ms)=>new Promise(function(r){setTimeout(r,ms)});
const uuid=${JSON.stringify(docUuid)};
let tab=null, last='';
for(let i=0;i<40;i++){
  if(i>0) await sleep(1000);
  try{ tab=await eda.dmt_EditorControl.openDocument(uuid); if(tab) break; last='openDocument returned '+String(tab); }
  catch(e){ last=String(e&&e.message||e); }
}
if(!tab) return {ok:false,stage:'open',error:last||'openDocument 未返回页签'};
let ready=false;
for(let i=0;i<20;i++){
  try{ ready=await eda.dmt_EditorControl.waitForDocumentReady(tab); if(ready) break; }catch(e){ last=String(e&&e.message||e); }
  await sleep(1000);
}
if(!ready) return {ok:false,stage:'ready',error:last||'文档未就绪'};
await sleep(1500);
let job=null;
try{ job=await eda.pcb_Document.startAutoRouting(${JSON.stringify(props)}); }
catch(e){ return {ok:false,stage:'start',error:String(e&&e.message||e)}; }
const jobId=job&&(job.jobId|| (job.job&&job.job.jobId)) || null;
return {ok:Boolean(jobId),jobId,raw:job};`;

const POLL_ROUTING = (jobId) => `try{ const s=await eda.pcb_Document.getAutoJobStatus(${JSON.stringify(jobId)}); return {ok:true,status:s}; }catch(e){ return {ok:false,error:String(e&&e.message||e)}; }`;

const SAVE_DOCUMENT = `try{ const saved=await eda.pcb_Document.save(); await new Promise(function(r){setTimeout(r,1500)}); return {ok:true,saved}; }catch(e){ return {ok:false,error:String(e&&e.message||e)}; }`;

function buildRoutingProps(option) {
  const props = { existingPrimitiveMode: 'keep', optimization: 0, cornerStyle: 0 };
  let nets = null;
  if (typeof option === 'string' && option.trim() && option !== 'true' && option !== 'all') {
    nets = option.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(nets) && nets.length) props.RoutingNets = nets;
  return { props, nets };
}

/**
 * 自动布线阶段：在输出工程副本上调用编辑器原生作业，轮询到终态后才保存并回写。
 * 不阻塞的 startAutoRouting 只有在 status=completed 时才提交几何；超时会调用 cancelAutoJob 并放弃回写。
 */
export function runAutorouteStage({ outputDir, option = true, geometryBefore, editorCheck = false, maxMs = 180000, pollMs = 5000, onProgress = null }) {
  if (process.env.ERESPIN_OFFLINE === '1') {
    return { requested: true, stage: 'autoroute', ran: false, passed: false, status: 'skipped', reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器自动布线' };
  }
  const started = Date.now();
  const snap = snapshotProject(outputDir);
  const tempRoot = mkdtempSync(join(tmpdir(), 'erespin-route-'));
  const tempProject = join(tempRoot, 'project');
  let sessionId = null;
  try {
    copyForEditor(outputDir, tempProject);
    const entry = findProjectEntry(tempProject);
    if (!entry) return { requested: true, stage: 'autoroute', ran: false, passed: false, status: 'failed', reason: '未找到 .eprj3 工程入口' };
    const open = runCli(['open', '--path', entry, '--headless', 'true'], { timeout: 120000 });
    if (!open.ok || !open.value?.sessionId) {
      return { requested: true, stage: 'autoroute', ran: false, passed: false, status: 'failed', reason: `编辑器打开工程失败：${open.error?.message ?? '未返回会话 ID'}` };
    }
    sessionId = open.value.sessionId;

    // 目标 PCB：取输出工程中第一个 PCB 文档。
    const files = loadProject(tempProject);
    const graph = buildGraph(files);
    const pcbDoc = graph.documents.find((d) => ['PCB', 'PCB_PAGE', 'BOARD'].includes(d.docType));
    if (!pcbDoc) return { requested: true, stage: 'autoroute', ran: false, passed: false, status: 'failed', reason: '输出工程中没有 PCB 文档' };
    // 改前 DRC 在布线前采集（工程当前内容），供改后增量对比。
    const preDrc = editorCheck ? collectEditorDrc(outputDir, graph) : null;

    const { props, nets } = buildRoutingProps(option);
    const start = invokeCode(sessionId, OPEN_AND_START_ROUTING(pcbDoc.uuid, props), 90000);
    if (!start.ok || !start.value?.ok) {
      return {
        requested: true, stage: 'autoroute', ran: false, passed: false, status: 'failed',
        reason: `启动自动布线失败：${start.error ?? start.value?.error ?? '未返回 jobId'}（stage=${start.value?.stage ?? 'invoke'}）`,
        props, pcb: { uuid: pcbDoc.uuid, path: pcbDoc.path }, durationMs: Date.now() - started,
      };
    }
    const jobId = start.value.jobId;
    let status = null;
    let timedOut = false;
    for (;;) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
      const poll = invokeCode(sessionId, POLL_ROUTING(jobId), 30000);
      status = poll.ok ? poll.value?.status : { state: 'unknown', error: poll.error };
      if (onProgress) { try { onProgress({ jobId, status, elapsedMs: Date.now() - started }); } catch { /* 忽略回调异常 */ } }
      if (status && ['completed', 'failed', 'canceled'].includes(status.state)) break;
      if (Date.now() - started > maxMs) { timedOut = true; break; }
    }
    if (timedOut) {
      // 超时丢弃：调用 cancelAutoJob 并关闭会话，不回写任何文件。
      try { invokeCode(sessionId, `try{ await eda.pcb_Document.cancelAutoJob(${JSON.stringify(jobId)}); return true; }catch(e){ return false; }`, 20000); } catch { /* 取消失败不阻塞清理 */ }
      return {
        requested: true, stage: 'autoroute', ran: true, passed: false, status: 'timeout',
        reason: `自动布线作业超过 ${maxMs} ms 仍未完成，已请求取消且不回写（未完成的作业不提交几何）`,
        jobId, lastStatus: status, props, nets, pcb: { uuid: pcbDoc.uuid, path: pcbDoc.path }, durationMs: Date.now() - started,
      };
    }
    if (!status || status.state !== 'completed') {
      return {
        requested: true, stage: 'autoroute', ran: true, passed: false, status: status?.state ?? 'unknown',
        reason: `自动布线作业未正常完成（state=${status?.state ?? 'unknown'}），不回写`,
        jobId, lastStatus: status, props, nets, pcb: { uuid: pcbDoc.uuid, path: pcbDoc.path }, durationMs: Date.now() - started,
      };
    }
    const saved = invokeCode(sessionId, SAVE_DOCUMENT, 120000);
    if (!saved.ok || !saved.value?.ok) {
      return {
        requested: true, stage: 'autoroute', ran: true, passed: false, status: 'save-failed',
        reason: `自动布线完成但保存失败：${saved.error ?? saved.value?.error ?? 'unknown'}`,
        jobId, lastStatus: status, props, nets, durationMs: Date.now() - started,
      };
    }
    // 关闭会话后再回写文件（避免编辑器占用句柄）。
    try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* ignore */ }
    sessionId = null;
    const changedFiles = copyBackChanges(tempProject, outputDir);
    const afterFiles = loadProject(outputDir);
    const afterGraph = buildGraph(afterFiles);
    const geometry = { before: geometryBefore ?? null, after: geometrySummary(afterGraph) };
    const geomChanged = geometryBefore ? geometryBefore.total !== geometry.after.total : changedFiles.length > 0;

    let drc = { ran: false, skipped: true, reason: '未启用 --editor-check' };
    if (editorCheck) {
      if (!preDrc || preDrc.ran !== true) {
        restoreSnapshot(outputDir, snap);
        return {
          requested: true, stage: 'autoroute', ran: true, passed: false, status: 'failed',
          reason: '自动布线前的编辑器 DRC 未执行，无法判定增量，已按保守策略回滚',
          jobId, lastStatus: status, props, nets, geometry, drc: { ran: false, pre: preDrc ? drcSummary(preDrc.items) : null }, durationMs: Date.now() - started,
        };
      }
      const postDrc = collectEditorDrc(outputDir, afterGraph);
      drc = diffBlocking(preDrc.items, postDrc.items);
      if (!postDrc.ran) {
        restoreSnapshot(outputDir, snap);
        return {
          requested: true, stage: 'autoroute', ran: true, passed: false, status: 'failed',
          reason: '自动布线后的编辑器 DRC 未执行，已回滚', jobId, lastStatus: status, props, nets, drc, durationMs: Date.now() - started,
        };
      }
      if (drc.addedCount > 0) {
        restoreSnapshot(outputDir, snap);
        return {
          requested: true, stage: 'autoroute', ran: true, passed: false, status: 'rejected-by-drc',
          reason: `自动布线完成后编辑器 DRC 新增 ${drc.addedCount} 条阻断违规，已回滚`,
          jobId, lastStatus: status, props, nets, pcb: { uuid: pcbDoc.uuid, path: pcbDoc.path }, save: { ok: true },
          changedFiles, geometry, geometryChanged: geomChanged, drc, durationMs: Date.now() - started,
        };
      }
    }
    return {
      requested: true, stage: 'autoroute', ran: true, passed: true, status: 'completed',
      jobId, lastStatus: status, props, nets,
      pcb: { uuid: pcbDoc.uuid, path: pcbDoc.path },
      save: { ok: true, value: saved.value?.saved ?? null, fileChanged: changedFiles.length > 0 },
      changedFiles, geometry, geometryChanged: geomChanged,
      drc, durationMs: Date.now() - started,
      note: '自动布线结果由编辑器原生引擎生成并已保存；启用 --editor-check 时已通过改前/改后增量门控，新增阻断违规会整单回滚。',
    };
  } catch (err) {
    restoreSnapshot(outputDir, snap);
    return { requested: true, stage: 'autoroute', ran: false, passed: false, status: 'failed', reason: `自动布线阶段异常：${err.message}`, durationMs: Date.now() - started };
  } finally {
    if (sessionId) { try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* ignore */ } }
    try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch { /* ignore */ }
  }
}

/* --------------------------- 换封装尝试（#5） --------------------------- */

function replacePayloadLine(raw, mutate) {
  const eol = raw.endsWith('\r') ? '\r' : '';
  const body = raw.slice(0, raw.length - 1 - eol.length);
  const k = body.indexOf('||');
  if (k < 0) return { text: raw, changed: false };
  const shell = JSON.parse(body.slice(0, k));
  const payload = JSON.parse(body.slice(k + 2));
  const before = JSON.stringify(payload);
  mutate(shell, payload);
  if (JSON.stringify(payload) === before) return { text: raw, changed: false };
  return { text: `${JSON.stringify(shell)}||${JSON.stringify(payload)}|${eol}`, changed: true };
}

/** 从原理图文件里找到目标位号当前指向的封装文档 UUID。 */
function targetFootprintUuid(files, schRel, designator) {
  const file = files.get(schRel);
  if (!file) return { ok: false, reason: `缺少原理图文件 ${schRel}` };
  const attrs = new Map();
  for (const r of file.records) {
    if (r.shell.type !== 'ATTR') continue;
    const p = r.payload.parentId ?? r.payload.partId ?? '';
    if (!p) continue;
    if (!attrs.has(p)) attrs.set(p, new Map());
    attrs.get(p).set(r.payload.key, r);
  }
  for (const r of file.records) {
    if (r.shell.type !== 'COMPONENT') continue;
    const d = attrs.get(r.shell.id)?.get('Designator');
    if (!d || String(d.payload.value) !== designator) continue;
    const fpName = r.payload?.attrs?.FootprintName;
    if (typeof fpName === 'string' && fpName.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(fpName);
        if (obj?.uuid) return { ok: true, uuid: String(obj.uuid), source: 'payload.attrs.FootprintName' };
      } catch { /* 继续尝试 ATTR */ }
    }
    const fpAttr = attrs.get(r.shell.id)?.get('Footprint')?.payload?.value;
    if (fpAttr) return { ok: true, uuid: String(fpAttr), source: 'ATTR Footprint' };
    // 重绑后原理图实例的 Footprint / FootprintName 可能为 null：目标封装 UUID 记在嵌入的 DEVICE 文档 attributes.Footprint 里。
    let devUuid = attrs.get(r.shell.id)?.get('Device')?.payload?.value ?? null;
    if (!devUuid && typeof r.payload?.attrs?.DeviceName === 'string' && r.payload.attrs.DeviceName.trim().startsWith('{')) {
      try { devUuid = JSON.parse(r.payload.attrs.DeviceName).uuid ?? null; } catch { /* ignore */ }
    }
    if (devUuid) {
      const docs = documentsOf(file.records, schRel);
      const devDoc = docs.find((d) => d.docType === 'DEVICE' && String(d.uuid) === String(devUuid));
      const devAttrs = devDoc?.records.find((x) => x.shell.type === 'META')?.payload?.attributes ?? {};
      if (devAttrs.Footprint) return { ok: true, uuid: String(devAttrs.Footprint), source: 'DEVICE.attributes.Footprint' };
    }
    return { ok: false, reason: `位号 ${designator} 没有可识别的目标封装引用` };
  }
  return { ok: false, reason: `原理图 ${schRel} 中找不到位号 ${designator}` };
}

/** 把 PCB 文件中目标位号的 ATTR Footprint 值改成目标封装文档 UUID。 */
function switchPcbFootprintRef(text, rel, designator, targetUuid) {
  const records = parseRecordStream(text, rel);
  const lines = records.lines;
  const attrs = new Map();
  for (const r of records) {
    if (r.shell.type !== 'ATTR') continue;
    const p = r.payload.parentId ?? r.payload.partId ?? '';
    if (!p) continue;
    if (!attrs.has(p)) attrs.set(p, new Map());
    attrs.get(p).set(r.payload.key, r);
  }
  for (const r of records) {
    if (r.shell.type !== 'COMPONENT') continue;
    const d = attrs.get(r.shell.id)?.get('Designator');
    if (!d || String(d.payload.value) !== designator) continue;
    const fp = attrs.get(r.shell.id)?.get('Footprint');
    if (!fp) return { ok: false, reason: `PCB 位号 ${designator} 没有 Footprint 属性` };
    if (String(fp.payload.value) === String(targetUuid)) return { ok: true, text, changed: [], already: true };
    const res = replacePayloadLine(lines[fp.lineNo - 1], (_s, p) => { p.value = targetUuid; });
    if (!res.changed) return { ok: false, reason: '写入 Footprint 引用失败' };
    lines[fp.lineNo - 1] = res.text;
    return { ok: true, text: lines.join('\n'), changed: [{ lineNo: fp.lineNo, field: 'ATTR Footprint', from: fp.payload.value, to: targetUuid }], already: false };
  }
  return { ok: false, reason: `PCB 文件 ${rel} 中找不到位号 ${designator}` };
}

/**
 * 换封装尝试阶段：把 PCB 器件的 Footprint 引用切到目标封装文档（由重绑阶段写入）。
 * 试切后必须重新打开编辑器采集 DRC；新增阻断违规 > 0 立即回滚（焊盘/走线不自动重绘，封装焊盘几何不同通常会导致新增 Clearance Error）。
 * 不做符号重绘：克隆符号沿用原引脚坐标，编辑器原生 replace 对符号外框偏差 > 5% 的目标会直接拒绝。
 */
export function runSwapFootprintStage({ outputDir, replacements, beforeGraph, editorCheck = false }) {
  const base = { requested: true, stage: 'swap-footprint' };
  if (process.env.ERESPIN_OFFLINE === '1') return { ...base, ran: false, passed: false, status: 'skipped', reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器 DRC 验证换封装' };
  if (!editorCheck) {
    return {
      ...base, ran: false, passed: false, status: 'skipped',
      reason: '换封装必须经过编辑器 DRC 门控（--editor-check）；未启用时拒绝盲切，避免把焊盘几何不匹配的封装套到已布线板上',
    };
  }
  const started = Date.now();
  const snap = snapshotProject(outputDir);
  const files = loadProject(outputDir);
  const pcbFiles = [...files.keys()].filter((rel) => /\.epcb2$/i.test(rel) && rel.toLowerCase().startsWith('pcb/'));
  const attempts = [];
  const updates = [];
  for (const rep of replacements) {
    const fp = targetFootprintUuid(files, rep.path, rep.designator);
    if (!fp.ok) { attempts.push({ designator: rep.designator, ok: false, reason: fp.reason }); continue; }
    const targetInPcb = pcbFiles.some((rel) => files.get(rel).records.some((r) => (r.shell.type === 'META' || r.shell.type === 'DOCHEAD' || r.shell.type === 'DOCUMENT') && String(r.shell.id ?? r.payload?.uuid ?? '') === String(fp.uuid)))
      || [...files.values()].some((f) => f.records.some((r) => String(r.shell.id ?? '') === String(fp.uuid)));
    let switched = false;
    let reason = null;
    for (const rel of pcbFiles) {
      const text = readFileSync(join(outputDir, rel), 'utf8');
      const res = switchPcbFootprintRef(text, rel, rep.designator, fp.uuid);
      if (!res.ok) { reason = res.reason; continue; }
      if (res.already) { attempts.push({ designator: rep.designator, ok: true, already: true, targetFootprintUuid: fp.uuid, file: rel, changed: [] }); switched = true; break; }
      updates.push({ rel, text: res.text });
      attempts.push({ designator: rep.designator, ok: true, already: false, targetFootprintUuid: fp.uuid, targetFootprintSource: fp.source, file: rel, changed: res.changed });
      switched = true;
      break;
    }
    if (!switched) attempts.push({ designator: rep.designator, ok: false, reason: reason ?? '目标封装文档不在 PCB 文件中' });
  }
  if (!updates.length) {
    const allAlready = attempts.length > 0 && attempts.every((a) => a.ok && a.already);
    return {
      ...base, ran: true, passed: allAlready, status: allAlready ? 'no-change' : 'failed',
      reason: allAlready ? 'PCB 已指向目标封装文档，无需切换' : attempts.map((a) => `${a.designator}: ${a.reason}`).join('；'),
      attempts, durationMs: Date.now() - started,
    };
  }
  // 试切前先采集一次 DRC（在写文件之前），作为增量比较的基线。
  let preDrc = null;
  try { preDrc = collectEditorDrc(outputDir, beforeGraph); } catch (err) {
    restoreSnapshot(outputDir, snap);
    return { ...base, ran: true, passed: false, status: 'failed', reason: `换封装前 DRC 采集异常，未试切：${err.message}`, attempts, durationMs: Date.now() - started };
  }
  for (const u of updates) writeFileSync(join(outputDir, u.rel), u.text, 'utf8');
  let afterDrc;
  try {
    const afterFiles = loadProject(outputDir);
    const afterGraph = buildGraph(afterFiles);
    afterDrc = collectEditorDrc(outputDir, afterGraph);
    const delta = diffBlocking(preDrc?.items, afterDrc.items);
    if (!preDrc?.ran || !afterDrc.ran) {
      restoreSnapshot(outputDir, snap);
      return {
        ...base, ran: true, passed: false, status: 'failed',
        reason: `编辑器 DRC 未执行（前=${preDrc.ran === true}，后=${afterDrc.ran === true}），已回滚换封装`,
        attempts, drc: { ran: false, pre: drcSummary(preDrc.items), after: drcSummary(afterDrc.items) }, durationMs: Date.now() - started,
      };
    }
    if (delta.addedCount > 0) {
      restoreSnapshot(outputDir, snap);
      return {
        ...base, ran: true, passed: false, status: 'rejected-by-drc',
        reason: `试切目标封装后编辑器 DRC 新增 ${delta.addedCount} 条阻断违规，已回滚（PCB 保留原封装文档与引用；焊盘/走线不自动重绘）`,
        attempts, drc: delta, durationMs: Date.now() - started,
        note: '封装焊盘尺寸/位置与板上走线、铜区不匹配时新增 Clearance Error，工具不会为了换封装而重绘已布线几何。',
      };
    }
    return {
      ...base, ran: true, passed: true, status: 'applied',
      reason: null, attempts, drc: delta, geometry: { before: geometrySummary(beforeGraph), after: geometrySummary(afterGraph) },
      durationMs: Date.now() - started,
      note: '目标封装与已有焊盘/走线几何兼容，PCB 封装引用已切换并通过 DRC 增量门控。',
    };
  } catch (err) {
    restoreSnapshot(outputDir, snap);
    return { ...base, ran: true, passed: false, status: 'failed', reason: `换封装复验异常，已回滚：${err.message}`, attempts, durationMs: Date.now() - started };
  }
}

/* ------------------------- 修复存量 DRC 尝试（#4） ------------------------- */

const IMPORT_CHANGES_CODE = (pcbUuid, schUuids) => `const sleep=(ms)=>new Promise(function(r){setTimeout(r,ms)});
async function open(uuid){
  for(let i=0;i<30;i++){ try{ const tab=await eda.dmt_EditorControl.openDocument(uuid); if(tab){ const ready=await eda.dmt_EditorControl.waitForDocumentReady(tab); if(ready) return tab; } }catch(e){} await sleep(1000); }
  return null;
}
const out={pcb:null,sch:[]};
const ptab=await open(${JSON.stringify(pcbUuid)});
if(!ptab) return {ok:false,stage:'open-pcb',out};
await sleep(2000);
try{ out.pcb=await eda.pcb_Document.importChanges({force:true}); }catch(e){ out.pcb={error:String(e&&e.message||e)}; }
await sleep(1500);
try{ out.pcbSave=await eda.pcb_Document.save(); }catch(e){ out.pcbSave='ERR '+String(e&&e.message||e); }
for(const u of ${JSON.stringify(schUuids)}){
  const tab=await open(u);
  if(!tab){ out.sch.push({uuid:u,error:'open-failed'}); continue; }
  await sleep(1500);
  let r=null; try{ r=await eda.sch_Document.importChanges({force:true}); }catch(e){ r={error:String(e&&e.message||e)}; }
  let s=null; try{ s=await eda.sch_Document.save(); }catch(e){ s='ERR '+String(e&&e.message||e); }
  out.sch.push({uuid:u,result:r,saved:s});
}
return {ok:true,out};`;

/**
 * 调用编辑器原生 importChanges({force:true}) 尝试消除网表同步类存量告警。
 * 只有工程内容确实变化且 DRC 未新增阻断违规时才保留；无变化或变差都恢复快照并如实报告。
 */
export function runImportChangesFixStage({ outputDir, beforeGraph, editorCheck = false }) {
  const base = { requested: true, stage: 'fix-drc' };
  if (process.env.ERESPIN_OFFLINE === '1') return { ...base, ran: false, passed: false, status: 'skipped', reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器' };
  if (!editorCheck) {
    return {
      ...base, ran: false, passed: false, status: 'skipped',
      reason: '修复存量必须经过编辑器 DRC 增量门控（--editor-check）；未启用时拒绝执行 importChanges，避免未经 DRC 验证的工程改动被保留',
    };
  }
  const started = Date.now();
  const snap = snapshotProject(outputDir);
  const files = loadProject(outputDir);
  const pcbDocs = beforeGraph.documents.filter((d) => ['PCB', 'PCB_PAGE', 'BOARD'].includes(d.docType));
  const schDocs = beforeGraph.documents.filter((d) => d.docType === 'SCH_PAGE');
  const beforeHashes = new Map([...snap].map(([rel, s]) => [rel, s.hash]));
  // 改动前采集 DRC 基线（在写入/回写任何文件之前）。
  let preDrcFix = null;
  try { preDrcFix = editorCheck ? collectEditorDrc(outputDir, beforeGraph) : null; } catch (err) {
    return { ...base, ran: false, passed: false, status: 'failed', reason: `修复前 DRC 采集异常，未执行：${err.message}`, durationMs: Date.now() - started };
  }
  const tempRoot = mkdtempSync(join(tmpdir(), 'erespin-import-'));
  const tempProject = join(tempRoot, 'project');
  let sessionId = null;
  let invokeResult = null;
  try {
    copyForEditor(outputDir, tempProject);
    const entry = findProjectEntry(tempProject);
    if (!entry) return { ...base, ran: false, passed: false, status: 'failed', reason: '未找到工程入口，未执行 importChanges', durationMs: Date.now() - started };
    const open = runCli(['open', '--path', entry, '--headless', 'true'], { timeout: 120000 });
    if (!open.ok || !open.value?.sessionId) return { ...base, ran: false, passed: false, status: 'failed', reason: `编辑器不可用：${open.error?.message ?? '未返回会话 ID'}`, durationMs: Date.now() - started };
    sessionId = open.value.sessionId;
    invokeResult = invokeCode(sessionId, IMPORT_CHANGES_CODE(pcbDocs[0]?.uuid ?? null, schDocs.map((d) => d.uuid).slice(0, 6)), 240000);
    try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* ignore */ }
    sessionId = null;
    if (!invokeResult.ok || !invokeResult.value?.ok) {
      restoreSnapshot(outputDir, snap);
      return { ...base, ran: true, passed: false, status: 'failed', reason: `importChanges 调用未成功：${invokeResult.error ?? invokeResult.value?.stage ?? 'unknown'}`, invoke: invokeResult.value ?? null, durationMs: Date.now() - started };
    }
    const changedFiles = copyBackChanges(tempProject, outputDir);
    const changedProjectFiles = changedFiles.filter((rel) => /\.(epcb2|esch2|eprj3)$/i.test(rel));
    const afterFiles = loadProject(outputDir);
    const afterGraph = buildGraph(afterFiles);
    const graphChanged = beforeGraph.geometry.length !== afterGraph.geometry.length
      || beforeGraph.components.size !== afterGraph.components.size
      || beforeGraph.padNets.length !== afterGraph.padNets.length
      || changedProjectFiles.some((rel) => beforeHashes.get(rel) !== sha(readFileSync(join(outputDir, rel), 'utf8')));
    if (!graphChanged) {
      restoreSnapshot(outputDir, snap);
      return {
        ...base, ran: true, passed: true, status: 'no-change',
        reason: 'importChanges({force:true}) 未改变工程内容（该存量网表告警无法由该接口自动消除），已保持原输出',
        invoke: invokeResult.value?.out ?? null, changedFiles, graphChanged: false, durationMs: Date.now() - started,
      };
    }
    let drc = { ran: false, skipped: true, reason: '未启用 --editor-check' };
    if (editorCheck) {
      if (!preDrcFix || preDrcFix.ran !== true) {
        restoreSnapshot(outputDir, snap);
        return { ...base, ran: true, passed: false, status: 'failed', reason: '修复前编辑器 DRC 未执行，无法判定增量，已回滚', invoke: invokeResult.value?.out ?? null, changedFiles, durationMs: Date.now() - started };
      }
      const after = collectEditorDrc(outputDir, afterGraph);
      if (after.ran !== true) {
        restoreSnapshot(outputDir, snap);
        return { ...base, ran: true, passed: false, status: 'failed', reason: `修复后编辑器 DRC 未执行（${after.error ?? after.reason ?? 'unknown'}），无法判定增量，已回滚`, invoke: invokeResult.value?.out ?? null, changedFiles, durationMs: Date.now() - started };
      }
      drc = diffBlocking(preDrcFix.items, after.items);
      if (drc.addedCount > 0) {
        restoreSnapshot(outputDir, snap);
        return {
          ...base, ran: true, passed: false, status: 'rejected-by-drc',
          reason: `importChanges 改动后编辑器 DRC 新增 ${drc.addedCount} 条阻断违规，已回滚`, invoke: invokeResult.value?.out ?? null, changedFiles, drc, durationMs: Date.now() - started,
        };
      }
    }
    return {
      ...base, ran: true, passed: true, status: drc.resolvedCount > 0 ? 'applied' : 'changed',
      reason: drc.ran && drc.resolvedCount > 0 ? `importChanges 消除了 ${drc.resolvedCount} 条违规` : 'importChanges 改动了工程但未证明减少违规，已保留（无新增阻断）',
      invoke: invokeResult.value?.out ?? null, changedFiles, geometry: { before: geometrySummary(beforeGraph), after: geometrySummary(afterGraph) }, drc, durationMs: Date.now() - started,
    };
  } catch (err) {
    restoreSnapshot(outputDir, snap);
    return { ...base, ran: true, passed: false, status: 'failed', reason: `importChanges 阶段异常，已保持原输出：${err.message}`, durationMs: Date.now() - started };
  } finally {
    if (sessionId) { try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* ignore */ } }
    try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch { /* ignore */ }
  }
}

/* ---------------------------- DRC 存量分诊 ---------------------------- */

/** 对单条编辑器 DRC 违规给出处置分类，不伪造「可自动修复」。 */
export function triageDrcItem(item) {
  const type = String(item?.type ?? '');
  const rule = String(item?.rule ?? '');
  const text = `${type} ${rule}`;
  if (/ATTRMATCHCODE/i.test(text)) {
    return { category: 'auto-with-rebind', autoFixable: true, action: '--rebind-library 写入目标 DEVICE 标准化属性后消除（目标位号）' };
  }
  if (/Netlist Error/i.test(type) && /Import Changes/i.test(rule)) {
    return { category: 'netlist-sync', autoFixable: true, action: '--rebind-library 同步两端器件文档；或尝试 --fix-drc 调用 importChanges（实测可能无效果）' };
  }
  if (/Clearance Error/i.test(text)) {
    return { category: 'manual-layout', autoFixable: false, action: '需人工移动走线/焊盘/铜区或调整间距规则，工具不自动改已布线几何' };
  }
  if (/Connection Error|Differential Pair|Copper|copperThickness|Track|Pad|Via|Drill|Silkscreen/i.test(text)) {
    return { category: 'manual-layout', autoFixable: false, action: '需人工检查布线/规则/封装，工具不自动修改设计意图' };
  }
  if (['warn', 'warning'].includes(type.toLowerCase())) {
    return { category: 'review-warning', autoFixable: false, action: '警告项需人工复核（部分器件标准化告警可随重绑消除）' };
  }
  return { category: 'manual-review', autoFixable: false, action: '需人工复核' };
}

export function summarizeDrcTriage(items) {
  const out = { total: 0, autoFixable: 0, manualRequired: 0, groups: {}, autoFixableItems: [], manualSample: [] };
  for (const it of items ?? []) {
    if (it?.type === 'invoke-error') continue;
    out.total += 1;
    const t = triageDrcItem(it);
    const key = `${t.category}|${it.domain}|${it.type}${it.rule ? `/${it.rule}` : ''}`;
    if (!out.groups[key]) out.groups[key] = { count: 0, category: t.category, autoFixable: t.autoFixable, action: t.action, domain: it.domain, type: it.type, rule: it.rule ?? '' };
    out.groups[key].count += 1;
    if (t.autoFixable) {
      out.autoFixable += 1;
      if (out.autoFixableItems.length < 20) out.autoFixableItems.push({ domain: it.domain, type: it.type, rule: it.rule ?? '', page: it.page ?? null, action: t.action });
    } else {
      out.manualRequired += 1;
      if (out.manualSample.length < 10) out.manualSample.push({ domain: it.domain, type: it.type, rule: it.rule ?? '', page: it.page ?? null, action: t.action });
    }
  }
  return out;
}
