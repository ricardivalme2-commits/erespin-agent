import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { loadProject, documentsOf, parseRecordStream } from '../core/records.mjs';
import { runCli } from './cli.mjs';
import { findProjectEntry } from './drc.mjs';

/** 从 sch/<SchematicName>/<PageName>.esch2 相对路径解析原理图名与图页名。 */
export function parseSchLocation(relPath) {
  const parts = String(relPath).split('/');
  if (parts.length >= 3 && parts[0].toLowerCase() === 'sch') {
    return { schematicName: parts[1], pageName: parts[2].replace(/\.esch2$/i, '') };
  }
  return null;
}

function copyProject(src, dest) {
  cpSync(src, dest, {
    recursive: true,
    filter: (p) => {
      const rel = relative(src, p);
      if (!rel) return true;
      return !rel.split(sep).some((s) => s.startsWith('.erespin-') || s === 'node_modules');
    },
  });
}

/** 在工程副本里列出未被占用的位号（Z 前缀，避免与真实位号冲突）。 */
function pickProbeDesignator(schFile) {
  const used = new Set();
  for (const rec of schFile.records) {
    if (rec.shell.type === 'ATTR' && rec.payload.key === 'Designator' && rec.payload.value) used.add(String(rec.payload.value));
  }
  for (let i = 1; i < 100; i += 1) {
    const cand = `ZREBIND${i}`;
    if (!used.has(cand)) return cand;
  }
  return `ZREBIND${Date.now()}`;
}

function docLinesOf(file, doc) {
  const lines = file.records.lines;
  const first = doc.records[0].lineNo;
  const last = doc.records[doc.records.length - 1].lineNo;
  return lines.slice(first - 1, last);
}

/**
 * 让本机嘉立创EDA在工程副本里放置一枚目标器件（按立创编号查库），
 * 再把编辑器自己写入的 SYMBOL / DEVICE 文档与实例记录采集出来。
 * 这样得到的文档格式与当前编辑器版本一致，等价于「在编辑器里放一颗料再抄下来」。
 */
export function harvestDevicePackage({ projectRoot, schRel, lcsc, position = { x: 6000, y: 6000 } }) {
  const loc = parseSchLocation(schRel);
  if (!loc) return { ok: false, reason: `无法从 ${schRel} 解析原理图/图页名` };
  if (!lcsc) return { ok: false, reason: '缺少目标器件的立创编号' };
  if (process.env.ERESPIN_OFFLINE === '1') return { ok: false, reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器库检索' };

  const originalFiles = loadProject(projectRoot);
  const schFile = originalFiles.get(schRel);
  if (!schFile) return { ok: false, reason: `工程中不存在 ${schRel}` };
  const pageUuid = documentsOf(schFile.records, schRel).find((d) => d.docType === 'SCH_PAGE')?.uuid;
  if (!pageUuid) return { ok: false, reason: `${schRel} 缺少原理图图页 UUID` };

  const tempRoot = mkdtempSync(join(tmpdir(), 'erespin-lib-'));
  const scratch = join(tempRoot, 'project');
  let sessionId = null;
  try {
    copyProject(projectRoot, scratch);
    const entry = findProjectEntry(scratch);
    if (!entry) return { ok: false, reason: '复制工程缺少 .eprj3 入口' };
    const open = runCli(['open', '--path', entry, '--headless', 'true'], { timeout: 120000 });
    if (!open.ok || !open.value?.sessionId) {
      return { ok: false, reason: `编辑器打开工程失败：${open.error?.message ?? '未知错误'}` };
    }
    sessionId = open.value.sessionId;
    const designator = pickProbeDesignator(schFile);
    const code = `const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const lcsc=${JSON.stringify(lcsc)};
let dev=null, lastErr='';
for (let i=0;i<25;i++) {
  try { const list=await eda.lib_Device.getByLcscIds([lcsc]); if (Array.isArray(list) && list.length) { dev=list[0]; break; } lastErr='库中未返回该立创编号'; }
  catch(e) { lastErr=String(e&&e.message||e); }
  await sleep(800);
}
if (!dev) return { ok:false, stage:'lookup', error:lastErr };
let info=null;
for (let i=0;i<20;i++) {
  try { info=await eda.dmt_Project.getCurrentProjectInfo(); if (info && info.uuid) break; } catch(e) { lastErr=String(e&&e.message||e); }
  await sleep(500);
}
if (!info || !info.uuid) return { ok:false, stage:'project', error:lastErr || '无法获取当前工程信息' };
if (!await eda.dmt_Project.waitForReady(info.uuid)) return {ok:false, stage:'project', error:'工程未就绪'};
const pages=await eda.dmt_Schematic.getAllSchematicPagesInfo();
const schematics=await eda.dmt_Schematic.getAllSchematicsInfo();
const page=Array.isArray(pages) && pages.find(p=>p.uuid===${JSON.stringify(pageUuid)});
const schematic=page && Array.isArray(schematics) && schematics.find(s=>s.uuid===page.parentSchematicUuid);
if (!page || !schematic) return {ok:false,stage:'page',error:'工程树中找不到目标图页 UUID；合成夹具可能不含完整工程索引'};
const opts={ projectId: info.uuid, schematicName: schematic.name, pageName: page.name, libraryUuid: dev.libraryUuid, name: dev.name, x: ${Number(position.x)}, y: ${Number(position.y)}, designator: ${JSON.stringify(designator)} };
let added=null;
try { added=await eda.sch_SourcePrimitiveComponent.add(opts); } catch(e) { return { ok:false, stage:'add', error:String(e&&e.message||e) }; }
if (!added || added.ok===false) return { ok:false, stage:'add', error: added && added.error ? JSON.stringify(added.error) : 'add 返回失败' };
// 部分版本在成功时只返回就绪标记，具体器件与符号还要在关会话后从磁盘核实。
const ready = r => r?.ok === true && r.value != null && r.value !== false &&
  (r.value.pendingDocs === undefined || (Array.isArray(r.value.pendingDocs) && !r.value.pendingDocs.length)) &&
  (r.value.pendingManifest === undefined || r.value.pendingManifest === false);
let persisted=null;
for (let i=0;i<15;i++) {
  try {
    persisted=await eda.sch_SourceDocument.waitForPersistReady({ projectId: info.uuid, schematicName:schematic.name, pageName:page.name });
    if (ready(persisted)) break;
    if (persisted?.error?.code==='PERSIST_FAILED') return {ok:false,stage:'persist',error:'PERSIST_FAILED'};
  } catch(e) { lastErr=String(e&&e.message||e); }
  await sleep(500);
}
if (!ready(persisted))
  return {ok:false,stage:'persist',error:persisted?.error?.message || lastErr || ('器件文档未确认落盘 '+JSON.stringify(persisted)?.slice(0,160))};
return { ok:true, designator:${JSON.stringify(designator)}, device:{ name:dev.name, libraryUuid:dev.libraryUuid, uuid:dev.uuid, symbolUuid:dev.symbolUuid, footprintUuid:dev.footprintUuid }, persisted: JSON.stringify(persisted).slice(0,160) };`;

    const inv = runCli(['invoke', '--session', sessionId, '--timeout', '90000', '--code', code], { timeout: 120000 });
    if (!inv.ok) return { ok: false, reason: `编辑器库检索/放置失败：${inv.error?.message ?? '未知错误'}` };
    const result = inv.value ?? {};
    if (!result.ok) return { ok: false, reason: `编辑器库检索/放置失败：${result.error ?? JSON.stringify(result)}` };

    if (process.env.ERESPIN_DEBUG==='1') process.stderr.write('waitForPersistReady '+result.persisted+'\n');
    // 关闭会话，确保副本文件已落盘。
    try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* 会话可能已结束 */ }
    sessionId = null;

    // 让出时间给写盘完成；最多等 5 秒直到目标文件出现新文档。
    let after = null;
    for (let i = 0; i < 20; i += 1) {
      after = loadProject(scratch);
      const afterSch = after.get(schRel);
      const beforeUuids = new Set(documentsOf(schFile.records, schRel).map((d) => d.uuid));
      const fresh = afterSch ? documentsOf(afterSch.records, schRel).filter((d) => !beforeUuids.has(d.uuid) && ['SYMBOL', 'DEVICE'].includes(d.docType)) : [];
      if (fresh.length >= 2) break;
      // 同步等待（不会持续占用事件循环很久）
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
    const afterSch = after.get(schRel);
    const beforeDocUuids = new Set(documentsOf(schFile.records, schRel).map((d) => d.uuid));
    const afterDocs = documentsOf(afterSch.records, schRel);
    const freshDocs = afterDocs.filter((d) => !beforeDocUuids.has(d.uuid));
    const newComp = afterSch.records.find((r) => {
      if (r.shell.type !== 'COMPONENT') return false;
      return !schFile.records.some((b) => b.shell.type === 'COMPONENT' && b.shell.id === r.shell.id);
    });
    if (!newComp) return { ok: false, reason: '编辑器未把探测器件写入副本工程' };
    const attrs = new Map();
    for (const r of afterSch.records) {
      if (r.shell.type === 'ATTR' && r.payload.parentId === newComp.shell.id) attrs.set(r.payload.key, r.payload.value);
    }
    // 已有同一器件的工程可能直接复用库文档，必须按实例引用匹配，不能任取第一个。
    const deviceId = attrs.get('Device');
    const deviceDoc = afterDocs.find(d=>d.docType==='DEVICE' && d.uuid===deviceId)
      ?? (!deviceId ? freshDocs.find(d=>d.docType==='DEVICE') : null);
    const symbolId = attrs.get('Symbol') ?? deviceDoc?.records.find(r=>r.shell.type==='META')?.payload?.attributes?.Symbol;
    const symbolDoc = afterDocs.find(d=>d.docType==='SYMBOL' && d.uuid===symbolId)
      ?? (!symbolId ? freshDocs.find(d=>d.docType==='SYMBOL') : null);
    if (!symbolDoc || !deviceDoc) return { ok: false, reason: '未采集到新嵌入的 SYMBOL / DEVICE 文档' };
    const deviceMeta = deviceDoc.records.find((r) => r.shell.type === 'META');
    const deviceAttributes = deviceMeta?.payload?.attributes ?? {};
    // 编辑器放置器件时同时写入了目标器件的 FOOTPRINT 文档（若该器件封装已弃用旧名，这一步对器件标准化检查是必要的）。
    const footprintDoc = freshDocs.find((d) => d.docType === 'FOOTPRINT')
      ?? freshDocs.find((d) => d.uuid === result.device?.footprintUuid)
      ?? null;
    const footprintTitle = footprintDoc?.records.find((r) => r.shell.type === 'META')?.payload?.title ?? null;
    return {
      ok: true,
      device: {
        name: result.device?.name ?? deviceAttributes['Manufacturer Part'] ?? null,
        libraryUuid: result.device?.libraryUuid ?? null,
        uuid: result.device?.uuid ?? null,
        lcsc,
        symbolUuid: symbolDoc.uuid,
        deviceUuid: deviceDoc.uuid,
        symbolTitle: symbolDoc.records.find((r) => r.shell.type === 'META')?.payload?.title ?? null,
        symbolLines: docLinesOf(afterSch, symbolDoc),
        deviceLines: docLinesOf(afterSch, deviceDoc),
        deviceAttributes,
        footprintDoc: footprintDoc ? {
          uuid: footprintDoc.uuid,
          title: footprintTitle,
          lines: docLinesOf(afterSch, footprintDoc),
        } : null,
        partId: newComp.payload.partId ?? null,
        probeDesignator: result.designator,
      },
    };
  } catch (err) {
    return { ok: false, reason: `采集库器件文档异常：${err.message}` };
  } finally {
    if (sessionId) {
      try { runCli(['session', 'close', '--session', sessionId, '--destroy'], { timeout: 30000 }); } catch { /* 忽略 */ }
    }
    try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch { /* 留给系统清理 */ }
  }
}
