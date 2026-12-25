import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { runCli, cliExecutable } from './cli.mjs';

/** 找到 .eprj3 文件夹工程的入口文件。 */
export function findProjectEntry(root) {
  if (!existsSync(root)) return null;
  if (statSync(root).isFile()) return root;
  const names = readdirSync(root);
  const candidates = names.filter((n) => /\.eprj3?$/i.test(n));
  const base = basename(root);
  const wants = [base, base.replace(/\.eprj3?$/i, '')];
  for (const w of wants) {
    for (const suffix of ['.eprj3', '.eprj']) {
      const hit = candidates.find((n) => n.toLowerCase() === `${w.toLowerCase()}${suffix}`);
      if (hit) return join(root, hit);
    }
  }
  if (candidates.length) return join(root, candidates[0]);
  return null;
}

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

function buildDrcCode(sch, pcb) {
  // open 返回后编辑器仍需数秒初始化；openDocument 可能暂时返回 undefined，这里轮询重试而不是当作失败。
  return `const schDocs=${JSON.stringify(sch)};const pcbDocs=${JSON.stringify(pcb)};
const out={sch:[],pcb:[]};
const sleep=function(ms){return new Promise(function(r){setTimeout(r,ms)});};
function hasData(v){
  if(v===null||v===undefined) return false;
  if(Array.isArray(v)) return v.some(hasData);
  if(typeof v!=='object') return false;
  if(typeof v.errorType==='string'&&(Array.isArray(v.objs)||v.errorObjType||v.ruleName)) return true;
  return Object.keys(v).some(function(k){return hasData(v[k])});
}
async function runOne(d,domain){
  let lastError='no attempt';
  for(let i=0;i<60;i++){
    try{
      const tabId=await eda.dmt_EditorControl.openDocument(d.uuid);
      if(typeof tabId!=='string'||!tabId){lastError='openDocument returned '+String(tabId);await sleep(500);continue;}
      const ready=await eda.dmt_EditorControl.waitForDocumentReady(tabId);
      if(!ready){lastError='document not ready';await sleep(500);continue;}
      await sleep(1500);
      // 预热一次：编辑器首次 DRC 调用可能在网表/图页尚未完全就绪时返回不完整结果（甚至空结果，如 PCB 的 Import Changes 状态）。
      try { await (domain==='sch'?eda.sch_Drc.check(true,false,true):eda.pcb_Drc.check(true,false,true)); } catch(e) { /* 预热失败不影响正式调用 */ }
      await sleep(1500);
      // 正式取两遍并合并（在同步层按签名去重）：编辑器 DRC 结果就绪有延迟，单次调用可能只拿到子集，并集更稳定。
      const r1=domain==='sch'?await eda.sch_Drc.check(true,false,true):await eda.pcb_Drc.check(true,false,true);
      await sleep(1500);
      const r2=domain==='sch'?await eda.sch_Drc.check(true,false,true):await eda.pcb_Drc.check(true,false,true);
      const rounds=[r1,r2];
      // 两遍都为空时不能直接当作「工程无违规」：冷启动后编辑器偶尔连续返回空。加时再补取，直到出现结果或补取次数用尽。
      for(let extra=0;extra<3;extra++){
        const has=domain==='sch'?rounds.some(function(x){return Array.isArray(x)&&x.length>0}):rounds.some(hasData);
        if(has) break;
        await sleep(2500);
        rounds.push(domain==='sch'?await eda.sch_Drc.check(true,false,true):await eda.pcb_Drc.check(true,false,true));
      }
      const result=domain==='sch'
        ? rounds.flatMap(function(x){return Array.isArray(x)?x:[]})
        : rounds;
      return {uuid:d.uuid,path:d.path,ready:ready,result:result,attempts:i+1};
    }catch(e){lastError=String(e&&e.message||e);await sleep(500);}
  }
  return {uuid:d.uuid,path:d.path,error:lastError};
}
for(const d of schDocs){out.sch.push(await runOne(d,'sch'));}
for(const d of pcbDocs){out.pcb.push(await runOne(d,'pcb'));}
return out;`;
}

function normalizeSch(raw) {
  const items = [];
  const seen = new Set();
  for (const page of raw?.sch ?? []) {
    if (page.error) {
      items.push({
        domain: 'sch', page: page.path ?? page.uuid, type: 'invoke-error', rule: '',
        primitives: [], error: page.error,
        signature: `sch-invoke-error|${page.uuid ?? ''}|${page.error}`,
      });
      continue;
    }
    for (const e of Array.isArray(page.result) ? page.result : []) {
      const primitives = (e.primitives ?? []).map((p) => `${p.primitiveId}:${p.name ?? ''}`).sort();
      const item = {
        domain: 'sch', page: page.path ?? page.uuid, type: e.type ?? '', rule: e.rule ?? '', primitives,
        signature: `sch|${e.type ?? ''}|${e.rule ?? ''}|${primitives.join(',')}`,
      };
      // 两遍 DRC 合并后按签名去重，每类违规只计一次。
      if (seen.has(item.signature)) continue;
      seen.add(item.signature);
      items.push(item);
    }
  }
  return items;
}

function collectPcbLeaves(node, out, page) {
  if (Array.isArray(node)) {
    for (const x of node) collectPcbLeaves(x, out, page);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (typeof node.errorType === 'string' && (Array.isArray(node.objs) || node.errorObjType || node.ruleName)) {
    // objs 里的 "err1"/"err2" 是编辑器每次调用自增的临时编号（同一会话两次 DRC 都会变化），不能进签名。
    const objs = (node.objs ?? (node.obj1?.id ? [node.obj1.id] : [])).map(String).filter((s) => !/^err\d+$/.test(s)).sort();
    const explanation = String(node.explanation?.str ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const signature = `pcb|${node.errorType}|${node.ruleName ?? ''}|${node.errorObjType ?? ''}|${node.net ?? ''}|${objs.join(',')}|${explanation}`;
    out.push({
      domain: 'pcb', page, type: node.errorType, rule: node.ruleName ?? '', net: node.net ?? '', objs, explanation, signature,
    });
    return;
  }
  for (const v of Object.values(node)) collectPcbLeaves(v, out, page);
}

function normalizePcb(raw) {
  const items = [];
  const seen = new Set();
  for (const page of raw?.pcb ?? []) {
    if (page.error) {
      items.push({
        domain: 'pcb', page: page.path ?? page.uuid, type: 'invoke-error', rule: '',
        primitives: [], error: page.error,
        signature: `pcb-invoke-error|${page.uuid ?? ''}|${page.error}`,
      });
      continue;
    }
    const found = [];
    collectPcbLeaves(page.result, found, page.path ?? page.uuid);
    for (const it of found) {
      // 两遍 DRC 合并后按签名去重，每类违规只计一次。
      if (seen.has(it.signature)) continue;
      seen.add(it.signature);
      items.push(it);
    }
  }
  return items;
}

function summarize(items, max = 12) {
  const byType = {};
  for (const it of items) {
    const key = `${it.domain}:${it.type || '(none)'}${it.rule ? `/${it.rule}` : ''}`;
    byType[key] = (byType[key] ?? 0) + 1;
  }
  return {
    itemCount: items.length,
    byType,
    clean: items.length === 0,
    sample: items.slice(0, max).map((it) => ({
      domain: it.domain, type: it.type, rule: it.rule, signature: it.signature,
      ...(it.page ? { page: it.page } : {}),
      ...(it.error ? { error: it.error } : {}),
    })),
  };
}

/** 多重集差：after 相比 before 新增的违规项（新违规）。 */
export function diffDrcItems(beforeItems, afterItems) {
  const remaining = new Map();
  for (const it of beforeItems) remaining.set(it.signature, (remaining.get(it.signature) ?? 0) + 1);
  const added = [];
  for (const it of afterItems) {
    const n = remaining.get(it.signature) ?? 0;
    if (n > 0) remaining.set(it.signature, n - 1);
    else added.push(it);
  }
  const resolved = [];
  for (const [sig, n] of remaining) {
    for (let i = 0; i < n; i += 1) {
      resolved.push(beforeItems.find((it) => it.signature === sig));
    }
  }
  return { added, resolved };
}

/**
 * 通过本机嘉立创EDA CLI 打开工程副本，运行原理图 ERC 与 PCB DRC。
 * 只读取 DRC 结果，不修改输入工程（在临时副本上打开）。
 * 结果为空时不能直接当作「工程干净」：冷启动的编辑器会话偶发整场 DRC 返回空（原理图与 PCB 都没有结果），
 * 因此会用新的编辑器会话再确认，最多 3 次，仍为空才记为确认无违规。
 */
export function collectEditorDrc(projectRoot, graph, options = {}) {
  if (options.offline) {
    return { available: false, skipped: true, reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器 DRC', items: [] };
  }
  const entry = findProjectEntry(projectRoot);
  if (!entry) {
    return { available: true, skipped: false, ran: false, error: `未在 ${projectRoot} 找到 .eprj3 工程入口文件`, items: [] };
  }
  const docs = Array.isArray(graph?.documents) ? graph.documents : [];
  const schDocs = docs.filter((d) => d.docType === 'SCH_PAGE').map((d) => ({ uuid: d.uuid, path: d.path }));
  const pcbDocs = docs.filter((d) => ['PCB', 'PCB_PAGE', 'BOARD'].includes(d.docType)).map((d) => ({ uuid: d.uuid, path: d.path }));
  if (!schDocs.length && !pcbDocs.length) {
    return { available: true, skipped: false, ran: false, error: '工程中没有可运行 DRC 的原理图页或 PCB 文档', items: [] };
  }

  const runOnce = () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'erespin-drc-'));
    const projectCopy = join(tempRoot, 'project');
    let sessionId = null;
    try {
      copyForEditor(projectRoot, projectCopy);
      const copyEntry = findProjectEntry(projectCopy);
      if (!copyEntry) return { available: true, skipped: false, ran: false, items: [], error: '复制后的工程缺少入口文件' };
      const open = runCli(['open', '--path', copyEntry, '--headless', 'true'], { timeout: 120000 });
      if (!open.ok) {
        // 只有「没有可用的 EDA CLI / 未安装客户端」才记为不可用（SKIPPED）；打开失败、超时、异常一律按调用失败处理，交由复验判失败。
        const noClient = open.error?.code === 'SPAWN_FAILED' && ['ENOENT', 'EACCES', 'ENOTFOUND'].includes(String(open.error?.errorCode ?? ''));
        if (noClient) {
          return { available: false, skipped: true, reason: `未找到可用的嘉立创EDA CLI（${cliExecutable()}），未调用编辑器 DRC：${open.error?.message ?? 'unknown'}`, items: [] };
        }
        return { available: true, skipped: false, ran: false, items: [], error: `编辑器打开工程失败：${open.error?.message ?? 'unknown'}`, pages: { sch: schDocs, pcb: pcbDocs } };
      }
      sessionId = open.value?.sessionId ?? null;
      if (!sessionId) {
        return { available: true, skipped: false, ran: false, items: [], error: '编辑器未返回会话 ID', pages: { sch: schDocs, pcb: pcbDocs } };
      }
      const code = buildDrcCode(schDocs, pcbDocs);
      const inv = runCli(['invoke', '--session', sessionId, '--timeout', '240000', '--code', code], { timeout: 260000 });
      if (!inv.ok) {
        return {
          available: true, skipped: false, ran: false, items: [],
          error: `编辑器 DRC 调用失败：${inv.error?.message ?? 'unknown'}`,
          pages: { sch: schDocs, pcb: pcbDocs },
        };
      }
      const items = [...normalizeSch(inv.value), ...normalizePcb(inv.value)];
      const invokeErrors = items.filter((it) => it.type === 'invoke-error');
      return {
        available: true, skipped: false, ran: true,
        ranAt: new Date().toISOString(),
        pages: { sch: schDocs.length, pcb: pcbDocs.length },
        items,
        itemCount: items.length,
        invokeErrors: invokeErrors.map((it) => ({ page: it.page, error: it.error })),
      };
    } catch (err) {
      // 调用过程中的异常同样属于「调用失败」，不能伪装成跳过（skipped）放行。
      return { available: true, skipped: false, ran: false, items: [], error: `编辑器 DRC 异常：${err.message}`, pages: { sch: schDocs, pcb: pcbDocs } };
    } finally {
      if (sessionId) {
        try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* 会话已关闭 */ }
      }
      try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch { /* 临时目录留给系统清理 */ }
    }
  };

  const needsConfirm = (r) => r && r.available === true && r.skipped === false
    && (r.ran === false || ((r.items?.length ?? 0) === 0 && (r.invokeErrors?.length ?? 0) === 0));
  let result = runOnce();
  let attempts = 1;
  // 空结果最多换 3 个会话确认；调用失败/超时最多换 2 个（避免每次都等满 invoke 超时）。
  while (needsConfirm(result) && attempts < (result.ran === false ? 2 : 3)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
    attempts += 1;
    const retry = runOnce();
    if (retry.ran === true) {
      // 重试拿到了结果就采用；首次失败（未执行）时也用重试结果替换。
      if (!result.ran || (retry.items?.length ?? 0) > 0 || (result.items?.length ?? 0) === 0) result = retry;
    } else if (!result.ran) {
      result = retry;
    }
  }
  if (result.ran) {
    result.attempts = attempts;
    result.emptyConfirmed = (result.items?.length ?? 0) === 0 && (result.invokeErrors?.length ?? 0) === 0;
  }
  return result;
}

function mentionsDesignator(item, designator) {
  const text = `${item.signature ?? ''} ${item.rule ?? ''} ${(item.primitives ?? []).join(',')} ${item.explanation ?? ''}`;
  const esc = String(designator).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])${esc}([^A-Za-z0-9_]|$)`).test(text);
}

/** 把编辑器 DRC 前后结果整理成报告字段。 */
export function buildEditorDrcReport({ enabled, baseline, after, replacements = [], allowPendingNetlistSync = false }) {
  if (!enabled) {
    return {
      enabled: false, ran: false, skipped: true, passed: null,
      reason: '未启用编辑器 ERC/DRC 检查（--editor-check 或 ERESPIN_EDITOR_CHECK=1）',
    };
  }
  if (!baseline || baseline.skipped || baseline.available === false) {
    return {
      enabled: true, ran: false, skipped: true, passed: null,
      reason: baseline?.reason ?? '基线编辑器 DRC 未执行',
    };
  }
  if (baseline.ran === false) {
    return {
      enabled: true, ran: false, skipped: false, passed: false,
      reason: baseline.error ?? '基线编辑器 DRC 调用失败',
    };
  }
  if (!after || after.skipped || after.available === false || after.ran === false) {
    return {
      enabled: true, ran: false, skipped: false, passed: false,
      reason: after?.error ?? after?.reason ?? '改版后编辑器 DRC 未执行',
      baseline: summarize(baseline.items ?? []),
    };
  }
  const isInvokeError = (it) => it?.type === 'invoke-error';
  const baseItems = (baseline.items ?? []).filter((it) => !isInvokeError(it));
  const afterItems = (after.items ?? []).filter((it) => !isInvokeError(it));
  const { added, resolved } = diffDrcItems(baseItems, afterItems);
  // 存量基线：改版后仍原样存在、未变化的违规项（非本次引入）。只做如实分类，不改未授权记录去消除。
  const addedRemain = new Map();
  for (const it of added) addedRemain.set(it.signature, (addedRemain.get(it.signature) ?? 0) + 1);
  const inheritedItems = afterItems.filter((it) => {
    const n = addedRemain.get(it.signature) ?? 0;
    if (n > 0) { addedRemain.set(it.signature, n - 1); return false; }
    return true;
  });
  const inheritedSummary = summarize(inheritedItems, 20);
  const touched = [];
  for (const rep of replacements) {
    for (const it of baseItems) {
      if (mentionsDesignator(it, rep.designator) && !touched.some((t) => t.signature === it.signature && t.designator === rep.designator)) {
        touched.push({ designator: rep.designator, domain: it.domain, type: it.type, rule: it.rule, page: it.page ?? null, signature: it.signature, resolved: resolved.some((r) => r?.signature === it.signature) });
      }
    }
  }
  // 单页 openDocument 失败（工程缺页/文件名带空格或中文等）不计入 DRC 违规项，单独列为未打开页面；
  // 基线就未打开的页面属存量覆盖缺口，不阻断；改版后新增打不开的页面判失败（不能当作通过）。
  const baselineInvoke = baseline.invokeErrors ?? [];
  const afterInvoke = after.invokeErrors ?? [];
  const invokeKey = (e) => `${e.page ?? ''}|${e.error ?? ''}`;
  const newInvoke = afterInvoke.filter((e) => !baselineInvoke.some((b) => invokeKey(b) === invokeKey(e)));
  const invokeErrors = newInvoke;
  const baselineSummary = summarize(baseItems);
  const afterSummary = summarize(afterItems);
  // 阻断判定只看向上新增的 error/fatal 类违规；新增 warn 如实列出但不阻断（如元数据阶段的器件标准化提醒，重绑后应消失）。
  const isWarn = (it) => ['warn', 'warning'].includes(String(it.type ?? '').toLowerCase());
  const addedBlocking = added.filter((it) => !isWarn(it));
  const addedWarnings = added.filter((it) => isWarn(it));
  // 元数据阶段只改器件属性、库引用要等重绑阶段：编辑器的 Netlist Error/Import Changes（原理图与 PCB 需重新导入）
  // 在启用重绑时先记为待重绑复验项，由重绑后的独立 DRC 判定是否消除；不启用重绑时仍按新增错误阻断。
  const isNetlistSync = (it) => /Netlist Error/i.test(String(it.type ?? '')) && /Import Changes/i.test(String(it.rule ?? ''));
  const deferred = allowPendingNetlistSync ? addedBlocking.filter(isNetlistSync) : [];
  const blocking = addedBlocking.filter((it) => !deferred.includes(it));
  return {
    enabled: true, ran: true, skipped: false,
    passed: blocking.length === 0 && newInvoke.length === 0,
    baseline: baselineSummary,
    after: afterSummary,
    inherited: inheritedSummary,
    baselineTouchedCount: touched.length,
    baselineTouched: touched.slice(0, 20),
    newViolationCount: blocking.length,
    newViolations: blocking.slice(0, 30).map((it) => ({ domain: it.domain, type: it.type, rule: it.rule, page: it.page ?? null, signature: it.signature })),
    pendingNetlistSyncCount: deferred.length,
    pendingNetlistSync: deferred.slice(0, 20).map((it) => ({ domain: it.domain, type: it.type, rule: it.rule, page: it.page ?? null, signature: it.signature })),
    allowPendingNetlistSync,
    newWarningCount: addedWarnings.length,
    newWarnings: addedWarnings.slice(0, 30).map((it) => ({ domain: it.domain, type: it.type, rule: it.rule, page: it.page ?? null, signature: it.signature })),
    resolvedCount: resolved.length,
    resolvedItems: resolved.slice(0, 20).map((it) => ({ domain: it?.domain ?? '', type: it?.type ?? '', rule: it?.rule ?? '', signature: it?.signature ?? '' })),
    invokeErrors,
    unopenedPages: afterInvoke.map((e) => ({ page: e.page ?? null, error: e.error ?? '' })),
    baselineUnopenedPages: baselineInvoke.map((e) => ({ page: e.page ?? null, error: e.error ?? '' })),
    baselineClean: baselineSummary.clean,
    note: '编辑器 ERC/DRC 增量检查：阻断判定为改版后不新增 error/fatal 类违规，也不新增打不开的页面；新增 warn 单列不阻断；单页 openDocument 失败单独列为 unopenedPages（基线与改后都打不开的页面属存量覆盖缺口，不冒充已检查）；基线存量违规（inherited）原样列出、不阻断，也不改写未授权记录去消除；与换型位号相关的基线项列在 baselineTouched 并标注重绑后是否消除（resolved）。增量比较不等同于电气重新验证。',
  };
}
