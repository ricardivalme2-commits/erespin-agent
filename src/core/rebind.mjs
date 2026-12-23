import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { parseRecordStream, documentsOf } from './records.mjs';
import { buildGraph, semanticDiff, displayDevice } from './graph.mjs';
import { checkPadNetMapping } from '../eda/verify.mjs';

/** 实例上由编辑器维护的结构性属性：换库重绑时保持原值，不由器件档案覆盖。 */
const STRUCTURAL_ATTRS = new Set([
  'Unique ID', 'Designator', 'Add into BOM', 'Convert to PCB', 'PCB Layer',
  'Footprint', 'Reuse Block', 'Group ID', 'Channel ID', 'Device', 'Symbol', 'Name',
]);

const GROUP_ORDER = ['SYMBOL', 'FOOTPRINT', 'DEVICE', 'FONT', 'BLOB', 'SCH_PAGE', 'PCB', 'PANEL'];

function insertIndexFor(fileRecords, docs, docType) {
  const groupRank = (t) => {
    const i = GROUP_ORDER.indexOf(t);
    return i < 0 ? GROUP_ORDER.length : i;
  };
  const same = docs.filter((d) => d.docType === docType);
  if (same.length) {
    const last = same[same.length - 1];
    return last.records[last.records.length - 1].lineNo; // 0-based：最后一行之后的插入点
  }
  // 没有同类文档：插在第一个顺序更靠后的文档之前；否则插在主文档（图页/PCB）之前。
  const target = docs.find((d) => groupRank(d.docType) > groupRank(docType));
  const fallback = docs.find((d) => ['SCH_PAGE', 'PCB', 'PANEL'].includes(d.docType)) ?? docs[docs.length - 1];
  const anchor = target ?? fallback;
  return anchor ? anchor.records[0].lineNo - 1 : fileRecords.lines.length - 1;
}

function applyLineOps(lines, ops) {
  // 从后往前应用；同一位置先替换/删除再插入。
  const sorted = [...ops].sort((a, b) => b.idx - a.idx || (a.kind === 'insert' ? 1 : -1));
  for (const op of sorted) {
    if (op.kind === 'delete') lines.splice(op.idx, 1);
    else if (op.kind === 'replace') lines[op.idx] = op.text;
    else if (op.kind === 'insert') lines.splice(op.idx, 0, ...op.lines);
  }
}

function attrMaps(records) {
  const byParent = new Map();
  for (const r of records) {
    if (r.shell.type !== 'ATTR') continue;
    const p = r.payload.parentId ?? r.payload.partId ?? '';
    if (!p) continue;
    if (!byParent.has(p)) byParent.set(p, new Map());
    byParent.get(p).set(r.payload.key, r);
  }
  return byParent;
}

function newAttrValue(key, pkg, currentValue) {
  if (key === 'Symbol') return pkg.symbolUuid;
  if (key === 'Device') return pkg.deviceUuid;
  if (key === 'Footprint') {
    // 原理图实例的 Footprint 属性常为空（由 DEVICE 文档解析显示）；原本有值时才跟随封装切换。
    return currentValue === null || currentValue === undefined || currentValue === '' ? undefined : pkg.footprintUuid;
  }
  if (STRUCTURAL_ATTRS.has(key)) return undefined; // 保持原值
  if (Object.prototype.hasOwnProperty.call(pkg.deviceAttributes ?? {}, key)) return pkg.deviceAttributes[key];
  return null; // 旧器件有、新器件没有的业务属性置空，与新放置器件的行为一致
}

function rebindSchFile(text, task) {
  const records = parseRecordStream(text, task.schRel);
  const docs = documentsOf(records, task.schRel);
  const lines = records.lines;
  const attrs = attrMaps(records);
  let comp = null;
  for (const r of records) {
    if (r.shell.type !== 'COMPONENT') continue;
    const d = attrs.get(r.shell.id)?.get('Designator');
    if (d && String(d.payload.value) === task.designator) { comp = r; break; }
  }
  if (!comp) return { ok: false, reason: `原理图文件 ${task.schRel} 中找不到位号 ${task.designator}` };
  const ops = [];
  const changed = [];
  // 1) 器件载荷：partId 切换；载荷内嵌的 attrs.DeviceName / FootprintName / SymbolName（JSON 或字符串）同步为目标器件
  const pkg = task.pkg;
  const payloadAttrs = { ...(comp.payload.attrs ?? {}) };
  const payloadDevice = payloadAttrs.DeviceName;
  const needPart = Boolean(pkg.partId) && comp.payload.partId !== pkg.partId;
  let payloadChanged = false;
  if (typeof payloadDevice === 'string' && payloadDevice.trim() !== '') {
    const raw = payloadDevice.trim();
    if (raw.startsWith('{')) {
      try {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === 'object' && (obj.name !== pkg.name || (pkg.deviceUuid && obj.uuid !== pkg.deviceUuid))) {
          obj.name = pkg.name;
          if (pkg.deviceUuid) obj.uuid = pkg.deviceUuid;
          payloadAttrs.DeviceName = JSON.stringify(obj);
          payloadChanged = true;
          changed.push({ lineNo: comp.lineNo, field: 'attrs.DeviceName', from: payloadDevice, to: payloadAttrs.DeviceName });
        }
      } catch { /* 非法 JSON：保留原样，由复验暴露 */ }
    } else if (raw !== pkg.name) {
      payloadAttrs.DeviceName = pkg.name;
      payloadChanged = true;
      changed.push({ lineNo: comp.lineNo, field: 'attrs.DeviceName', from: payloadDevice, to: pkg.name });
    }
  }
  if (typeof payloadAttrs.SymbolName === 'string' && payloadAttrs.SymbolName.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(payloadAttrs.SymbolName);
      if (obj && typeof obj === 'object' && (obj.name !== pkg.name || obj.uuid !== pkg.symbolUuid)) {
        const before = payloadAttrs.SymbolName;
        payloadAttrs.SymbolName = JSON.stringify({ name: pkg.name, uuid: pkg.symbolUuid, source: obj.source ?? '' });
        payloadChanged = true;
        changed.push({ lineNo: comp.lineNo, field: 'attrs.SymbolName', from: before, to: payloadAttrs.SymbolName });
      }
    } catch { /* 非法 JSON：保留原样，由复验暴露 */ }
  }
  if (typeof payloadAttrs.FootprintName === 'string' && payloadAttrs.FootprintName.trim().startsWith('{') && pkg.footprintUuid) {
    try {
      const obj = JSON.parse(payloadAttrs.FootprintName);
      const fpName = pkg.footprintReuse || obj?.name || '';
      if (obj && typeof obj === 'object' && (obj.uuid !== pkg.footprintUuid || obj.name !== fpName)) {
        const before = payloadAttrs.FootprintName;
        payloadAttrs.FootprintName = JSON.stringify({ name: fpName, uuid: pkg.footprintUuid, source: obj.source ?? '' });
        payloadChanged = true;
        changed.push({ lineNo: comp.lineNo, field: 'attrs.FootprintName', from: before, to: payloadAttrs.FootprintName });
      }
    } catch { /* 非法 JSON：保留原样，由复验暴露 */ }
  }
  if (needPart || payloadChanged) {
    const next = { ...comp.payload };
    if (needPart) next.partId = pkg.partId;
    if (payloadChanged) next.attrs = payloadAttrs;
    const eol = lines[comp.lineNo - 1].endsWith('\r') ? '\r' : '';
    ops.push({ kind: 'replace', idx: comp.lineNo - 1, text: `${JSON.stringify(comp.shell)}||${JSON.stringify(next)}|${eol}` });
    if (needPart) changed.push({ lineNo: comp.lineNo, field: 'partId', from: comp.payload.partId, to: pkg.partId });
  }
  // 2) 实例属性同步
  for (const rec of records) {
    if (rec.shell.type !== 'ATTR' || rec.payload.parentId !== comp.shell.id) continue;
    const key = rec.payload.key;
    const value = newAttrValue(key, pkg, rec.payload.value);
    if (value === undefined) continue;
    if (value === null) {
      // 旧器件独有的业务属性在新器件里不存在：删除该属性记录，而不是留一条 null 值。
      // 编辑器对残留空属性会认为器件数据未同步，DRC 报 Netlist Error/Import Changes。
      ops.push({ kind: 'delete', idx: rec.lineNo - 1 });
      changed.push({ lineNo: rec.lineNo, field: key, from: rec.payload.value, to: null, removed: true });
      continue;
    }
    if (String(rec.payload.value ?? '') === String(value ?? '')) continue;
    const next = { ...rec.payload, value };
    const eol = lines[rec.lineNo - 1].endsWith('\r') ? '\r' : '';
    ops.push({ kind: 'replace', idx: rec.lineNo - 1, text: `${JSON.stringify(rec.shell)}||${JSON.stringify(next)}|${eol}` });
    changed.push({ lineNo: rec.lineNo, field: key, from: rec.payload.value, to: value });
  }
  // 3) 插入目标器件的 SYMBOL / DEVICE 文档（已存在同 uuid 时跳过）
  const existing = new Set(docs.map((d) => d.uuid));
  const added = [];
  for (const [docType, docLines, uuid] of [
    ['FOOTPRINT', pkg.footprintLines, pkg.footprintUuid],
    ['SYMBOL', pkg.symbolLines, pkg.symbolUuid],
    ['DEVICE', pkg.deviceLines, pkg.deviceUuid],
  ]) {
    if (!Array.isArray(docLines) || !docLines.length || existing.has(uuid)) continue;
    const idx = insertIndexFor(records, docs, docType);
    ops.push({ kind: 'insert', idx, lines: docLines });
    added.push({ docType, uuid, lines: docLines.length });
  }
  applyLineOps(lines, ops);
  return { ok: true, text: lines.join('\n'), changed, added };
}

function rebindPcbFile(text, task, rel) {
  const records = parseRecordStream(text, rel);
  const docs = documentsOf(records, rel);
  const lines = records.lines;
  const attrs = attrMaps(records);
  let comp = null;
  for (const r of records) {
    if (r.shell.type !== 'COMPONENT') continue;
    const d = attrs.get(r.shell.id)?.get('Designator');
    if (d && String(d.payload.value) === task.designator) { comp = r; break; }
  }
  if (!comp) return { ok: true, found: false, text, changed: [], added: [] };
  const pkg = task.pkg;
  const ops = [];
  const changed = [];
  // 载荷 attrs.DeviceName：真实工程为 {name,source,uuid} JSON，夹具为纯字符串
  const rawDevice = comp.payload?.attrs?.DeviceName;
  if (typeof rawDevice === 'string' && rawDevice.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(rawDevice);
      if (obj && typeof obj === 'object' && (obj.name !== pkg.name || obj.uuid !== pkg.deviceUuid)) {
        const nextObj = { name: pkg.name, source: obj.source ?? '', uuid: pkg.deviceUuid };
        const next = { ...comp.payload, attrs: { ...(comp.payload.attrs ?? {}), DeviceName: JSON.stringify(nextObj) } };
        const eol = lines[comp.lineNo - 1].endsWith('\r') ? '\r' : '';
        ops.push({ kind: 'replace', idx: comp.lineNo - 1, text: `${JSON.stringify(comp.shell)}||${JSON.stringify(next)}|${eol}` });
        changed.push({ lineNo: comp.lineNo, field: 'DeviceName', from: rawDevice, to: next.attrs.DeviceName });
      }
    } catch { /* 非法 JSON：保留原样，由复验暴露 */ }
  } else if (typeof rawDevice === 'string' && rawDevice && rawDevice !== pkg.name) {
    const next = { ...comp.payload, attrs: { ...(comp.payload.attrs ?? {}), DeviceName: pkg.name } };
    const eol = lines[comp.lineNo - 1].endsWith('\r') ? '\r' : '';
    ops.push({ kind: 'replace', idx: comp.lineNo - 1, text: `${JSON.stringify(comp.shell)}||${JSON.stringify(next)}|${eol}` });
    changed.push({ lineNo: comp.lineNo, field: 'DeviceName', from: rawDevice, to: pkg.name });
  }
  for (const rec of records) {
    if (rec.shell.type !== 'ATTR' || rec.payload.parentId !== comp.shell.id) continue;
    if (rec.payload.key !== 'Device') continue;
    if (String(rec.payload.value ?? '') === String(pkg.deviceUuid)) continue;
    const next = { ...rec.payload, value: pkg.deviceUuid };
    const eol = lines[rec.lineNo - 1].endsWith('\r') ? '\r' : '';
    ops.push({ kind: 'replace', idx: rec.lineNo - 1, text: `${JSON.stringify(rec.shell)}||${JSON.stringify(next)}|${eol}` });
    changed.push({ lineNo: rec.lineNo, field: 'Device', from: rec.payload.value, to: pkg.deviceUuid });
  }
  // 板上封装文档随库封装改名：几何/焊盘不动，只把 META 的 title/tags/source 指向原理图新嵌入的目标封装文档。
  // 编辑器网表比对据此认定原理图与 PCB 封装一致；不这样做时重绑后 DRC 会报 Netlist Error/Import Changes，
  // 且「Import Changes」会要求把板上封装整颗换成库封装、丢掉已布线几何。
  const pcbFpRef = attrs.get(comp.shell.id)?.get('Footprint')?.payload?.value;
  const boardFpDoc = pcbFpRef ? docs.find((d) => d.docType === 'FOOTPRINT' && d.uuid === String(pcbFpRef)) : null;
  if (boardFpDoc && pkg.footprintUuid && boardFpDoc.uuid !== pkg.footprintUuid) {
    const meta = boardFpDoc.records.find((r) => r.shell.type === 'META');
    if (meta) {
      const payload = { ...meta.payload };
      let metaChanged = false;
      if (pkg.footprintReuse && payload.title !== pkg.footprintReuse) {
        payload.title = pkg.footprintReuse;
        metaChanged = true;
      }
      if (Array.isArray(payload.tags) && pkg.footprintReuse) {
        const tag = String(pkg.footprintReuse).split('_')[0];
        if (tag && JSON.stringify(payload.tags) !== JSON.stringify([tag])) { payload.tags = [tag]; metaChanged = true; }
      }
      if (typeof payload.source === 'string' && payload.source.includes('|')) {
        const nextSource = `${pkg.footprintUuid}${payload.source.slice(payload.source.indexOf('|'))}`;
        if (payload.source !== nextSource) { payload.source = nextSource; metaChanged = true; }
      }
      if (metaChanged) {
        const eol = lines[meta.lineNo - 1].endsWith('\r') ? '\r' : '';
        ops.push({ kind: 'replace', idx: meta.lineNo - 1, text: `${JSON.stringify(meta.shell)}||${JSON.stringify(payload)}|${eol}` });
        changed.push({
          lineNo: meta.lineNo, field: 'boardFootprintMeta',
          from: { title: meta.payload.title ?? null, source: meta.payload.source ?? null },
          to: { title: payload.title ?? null, source: payload.source ?? null },
        });
      }
    }
  }
  const existing = new Set(docs.map((d) => d.uuid));
  const added = [];
  // PCB 侧保持原封装文档与 Footprint 引用不变：pin-to-pin 换型复用板上已有的焊盘/走线几何，
  // 只在原理图嵌入目标供应商封装名以满足器件标准化检查（避免把略有尺寸差异的库封装套到已布线板上）。
  // 原理图新引入的 FOOTPRINT 文档也要原样带入 PCB：编辑器导入网表差异（Import Changes）会按
  // 原理图文档补全 PCB 文档集，缺少这份文档时重绑后 DRC 仍报 Netlist Error/Import Changes。
  // 若复用旧封装（uuid 已在 PCB 中），existing 命中会跳过。
  for (const [docType, docLines, uuid] of [
    ['SYMBOL', pkg.symbolLines, pkg.symbolUuid],
    ['FOOTPRINT', pkg.footprintLines, pkg.footprintUuid],
    ['DEVICE', pkg.deviceLines, pkg.deviceUuid],
  ]) {
    if (!Array.isArray(docLines) || !docLines.length || existing.has(uuid)) continue;
    const idx = insertIndexFor(records, docs, docType);
    ops.push({ kind: 'insert', idx, lines: docLines });
    added.push({ docType, uuid, lines: docLines.length });
  }
  applyLineOps(lines, ops);
  return { ok: true, found: true, text: lines.join('\n'), changed, added };
}

/**
 * 把采集到的目标器件库文档写入已提交的输出工程，并把被换型器件的库引用切换到新文档。
 * 修改多个文件时先全部算好再写；返回逐文件变更统计。
 */
export function applyDeviceRebind(projectRoot, projectFiles, tasks) {
  // 同一文件可能被多个任务修改（例如同一张原理图/PCB 里换两颗器件）：
  // 每个任务基于「已累积的文本」继续改写，最后统一写回，避免后一个任务覆盖前一个任务的改动。
  const pending = new Map();
  const results = [];
  const currentText = (rel) => (pending.has(rel) ? pending.get(rel) : readFileSync(join(projectRoot, rel), 'utf8'));
  const settle = (rel, prevText, nextText) => { if (nextText !== prevText) pending.set(rel, nextText); };
  for (const task of tasks) {
    const schFile = projectFiles.get(task.schRel);
    if (!schFile) { results.push({ designator: task.designator, ok: false, reason: `缺少 ${task.schRel}` }); continue; }
    const schText = currentText(task.schRel);
    const sch = rebindSchFile(schText, task);
    if (!sch.ok) { results.push({ designator: task.designator, ok: false, reason: sch.reason }); continue; }
    settle(task.schRel, schText, sch.text);
    const item = { designator: task.designator, ok: true, to: task.to, lcsc: task.lcsc ?? null, from: task.from ?? null, schRel: task.schRel, changed: sch.changed, addedDocs: sch.added.map((x) => ({ file: task.schRel, ...x })), pcb: [] };
    // PCB 侧同步
    for (const rel of projectFiles.keys()) {
      if (!/\.epcb2$/i.test(rel) || !rel.toLowerCase().startsWith('pcb/')) continue;
      const pcbText = currentText(rel);
      const pcb = rebindPcbFile(pcbText, task, rel);
      if (!pcb.found) continue;
      settle(rel, pcbText, pcb.text);
      item.pcb.push({ file: rel, changed: pcb.changed, addedDocs: pcb.added });
      item.changed = item.changed.concat(pcb.changed.map((c) => ({ ...c, file: rel })));
    }
    results.push(item);
  }
  if (results.some((r) => !r.ok)) return { ok: false, results, written: [] };
  for (const [rel, text] of pending) writeFileSync(join(projectRoot, rel), text, 'utf8');
  return { ok: true, results, written: [...pending.keys()] };
}

/**
 * 重绑后的语义复验：除目标位号的器件引用字段与新增的 SYMBOL/DEVICE 文档外，其余一律不得变化。
 */
export function verifyRebind({ originalGraph, beforeRebindGraph, reboundGraph, tasks, reboundFiles }) {
  const violations = [];
  const reboundDesignators = new Set(tasks.map((t) => t.designator));
  const diff = semanticDiff(beforeRebindGraph, reboundGraph);
  for (const ch of diff.changes) {
    // 行号在插入库文档后会整体平移，semanticDiff 里按行号对齐的 pad-net-changed 不能用；焊盘映射由下面的 checkPadNetMapping 按器件 ID 校验。
    if (ch.kind === 'pad-net-changed') continue;
    if (ch.kind === 'component-changed' && reboundDesignators.has(ch.designator)) continue;
    violations.push({ code: 'UNEXPECTED_CHANGE', message: `重绑引入了非目标改动：${ch.kind} ${ch.designator ?? ''} ${ch.field ?? ''}` });
  }
  if (diff.addedNets.length || diff.removedNets.length) violations.push({ code: 'NET_SET_CHANGED', message: '重绑改变了网络集合' });
  // 焊盘映射必须与「重绑前」一致：记录级阶段若做过焊盘重映射（pinRemap），重绑前图里已经是重映射后的焊盘号，
  // 不能再拿改版前的 originalGraph 对比，否则任何带焊盘号变化的换型开启 --rebind-library 都会被误判为 PAD_NET_CHANGED。
  const pad = checkPadNetMapping(beforeRebindGraph, reboundGraph, { replacements: [], pinRemap: [] });
  if (!pad.passed) violations.push({ code: 'PAD_NET_CHANGED', message: `重绑改变了焊盘-网络映射（差异 ${pad.changed.length + pad.added.length + pad.removed.length} 处）` });

  const origDesignators = [...originalGraph.components.values()].map((c) => c.designator).sort();
  const newDesignators = [...reboundGraph.components.values()].map((c) => c.designator).sort();
  if (JSON.stringify(origDesignators) !== JSON.stringify(newDesignators)) violations.push({ code: 'DESIGNATOR_SET_CHANGED', message: '重绑改变了位号集合' });
  for (const c of reboundGraph.components.values()) {
    const base = originalGraph.components.get(c.key);
    if (!base) { violations.push({ code: 'COMPONENT_KEY_CHANGED', message: `器件键变化：${c.designator}` }); continue; }
    if (JSON.stringify([base.x, base.y, base.rotation]) !== JSON.stringify([c.x, c.y, c.rotation])) {
      violations.push({ code: 'POSITION_CHANGED', message: `${c.designator} 位置或角度变化` });
    }
  }
  // 嵌入库文档（SYMBOL / FOOTPRINT）本身带图形记录，新增克隆文档必然增加这些记录；只比对图页/板级几何。
  const boardGeometry = (g) => g.geometry.filter((x) => !['SYMBOL', 'FOOTPRINT', 'DEVICE'].includes(x.docType));
  const beforeGeo = boardGeometry(originalGraph);
  const afterGeo = boardGeometry(reboundGraph);
  if (beforeGeo.length !== afterGeo.length) violations.push({ code: 'GEOMETRY_COUNT_CHANGED', message: `重绑改变了图页/板级几何图元数量（${beforeGeo.length} → ${afterGeo.length}）` });
  else if (beforeGeo.some((x, i) => x.type !== afterGeo[i].type || x.hash !== afterGeo[i].hash)) {
    violations.push({ code: 'GEOMETRY_CHANGED', message: '重绑改变了图页/板级几何图元内容' });
  }
  if (JSON.stringify(originalGraph.outlines.map((o) => o.pathData)) !== JSON.stringify(reboundGraph.outlines.map((o) => o.pathData))) {
    violations.push({ code: 'OUTLINE_CHANGED', message: '重绑改变了板框' });
  }

  // 文档：只允许新增 SYMBOL / DEVICE 文档
  const origDocs = new Map(originalGraph.documents.map((d) => [`${d.path}|${d.uuid}`, d]));
  const newDocs = reboundGraph.documents.map((d) => ({ ...d, key: `${d.path}|${d.uuid}` }));
  const addedDocs = newDocs.filter((d) => !origDocs.has(d.key));
  const removedDocs = [...origDocs.keys()].filter((k) => !newDocs.some((d) => d.key === k));
  const reboundFootprints = new Set(tasks.map((t) => String(t.pkg?.footprintUuid ?? '')));
  for (const d of addedDocs) {
    const okDoc = ['SYMBOL', 'DEVICE'].includes(d.docType)
      || (d.docType === 'FOOTPRINT' && (/\.esch2$/i.test(d.path) || reboundFootprints.has(String(d.uuid))));
    if (!okDoc) violations.push({ code: 'UNEXPECTED_DOC', message: `重绑新增了非库文档或未知封装文档：${d.docType} ${d.path}` });
  }
  for (const k of removedDocs) violations.push({ code: 'DOC_REMOVED', message: `重绑移除了文档：${k}` });

  // 目标位号引用核验
  const designatorChecks = [];
  const hasVal = (v) => v !== null && v !== undefined && String(v).trim() !== '';
  for (const task of tasks) {
    const schComp = [...reboundGraph.components.values()].find((c) => c.designator === task.designator && c.domain === 'sch');
    const origSchComp = [...originalGraph.components.values()].find((c) => c.designator === task.designator && c.domain === 'sch') ?? null;
    const expected = {
      manufacturerPart: task.pkg.deviceAttributes?.['Manufacturer Part'] ?? task.to,
      supplierPart: task.pkg.deviceAttributes?.['Supplier Part'] ?? task.lcsc,
      symbol: task.pkg.symbolUuid,
      device: task.pkg.deviceUuid,
      footprint: task.pkg.footprintUuid ?? null,
      partId: task.pkg.partId,
    };
    const schActual = schComp ? {
      deviceName: String(schComp.deviceName ?? ''),
      manufacturerPart: schComp.manufacturerPart,
      supplierPart: schComp.supplierPart,
      symbol: schComp.symbol,
      device: schComp.device,
      footprint: schComp.footprint ?? null,
      footprintRef: schComp.footprintRef ?? null,
      partId: schComp.partId,
    } : null;
    const schFootprintRef = schActual ? (schActual.footprintRef ?? schActual.footprint) : null;
    // 实例未携带的 BOM/引用属性（只存 Device UUID、由嵌入 DEVICE 文档决定型号的工程实例）不要求凭空出现；
    // 基线里明确存在的属性才逐项比对目标值。
    const hadMpn = hasVal(origSchComp?.manufacturerPart);
    const hadSp = hasVal(origSchComp?.supplierPart);
    const hadSymbolAttr = hasVal(origSchComp?.symbol);
    const hadDeviceAttr = hasVal(origSchComp?.device);
    const schOk = Boolean(schComp)
      && displayDevice(schActual.deviceName) === String(task.pkg.name ?? task.to)
      && (!hadMpn || String(schActual.manufacturerPart) === String(expected.manufacturerPart))
      && (!hadSp || String(schActual.supplierPart) === String(expected.supplierPart))
      && (!hadSymbolAttr || String(schActual.symbol) === String(expected.symbol))
      && (!hadDeviceAttr || String(schActual.device) === String(expected.device))
      && (schFootprintRef === null || String(schFootprintRef) === String(expected.footprint))
      && String(schActual.partId) === String(expected.partId);

    // PCB 侧：工程可能有多块板，每块板上的目标位号都要核对 DeviceName(JSON 或 DEVICE 文档标题)/Device 引用，
    // 且封装引用必须与各自基线一致（pin-to-pin 换型保留板上原有焊盘与走线几何）。
    const pcbChecks = [];
    for (const pcbComp of [...reboundGraph.components.values()].filter((c) => c.designator === task.designator && c.domain === 'pcb')) {
      const basePcb = originalGraph.components.get(pcbComp.key)
        ?? [...originalGraph.components.values()].find((c) => c.domain === 'pcb' && c.designator === task.designator && c.path === pcbComp.path && String(c.id) === String(pcbComp.id))
        ?? null;
      let devName = String(pcbComp.deviceName ?? '');
      let devUuid = null;
      try {
        const obj = JSON.parse(devName);
        devName = obj?.name ?? '';
        devUuid = obj?.uuid ?? null;
      } catch { /* 纯字符串或已由 DEVICE 文档标题还原的名称 */ }
      const actual = {
        path: pcbComp.path, id: pcbComp.id, deviceName: devName, deviceUuid: devUuid,
        deviceAttr: pcbComp.device ?? null, footprint: pcbComp.footprint ?? null,
      };
      const ok = devName === String(task.pkg.name ?? task.to)
        && (devUuid === null || String(devUuid) === String(task.pkg.deviceUuid))
        && (!hasVal(basePcb?.device) || String(actual.deviceAttr) === String(expected.device))
        && String(actual.footprint ?? '') === String(basePcb?.footprint ?? '');
      pcbChecks.push({ ...actual, ok });
    }
    const pcbOk = pcbChecks.length > 0 && pcbChecks.every((x) => x.ok);
    const pcbActual = pcbChecks.length === 1 ? pcbChecks[0] : pcbChecks;
    const ok = schOk && pcbOk;
    if (!ok) violations.push({ code: 'REBIND_REFERENCE_MISMATCH', message: `${task.designator} 重绑后库引用与目标器件不一致` });
    designatorChecks.push({ designator: task.designator, ok, expected, sch: schActual, pcb: pcbActual, pcbChecks });
  }

  // 文档数量与记录行统计
  const docStats = {
    added: addedDocs.map((d) => ({ path: d.path, docType: d.docType, uuid: d.uuid, records: d.records })),
    removed: removedDocs,
  };
  return {
    passed: violations.length === 0,
    violations,
    designatorChecks,
    docStats,
    changedComponents: diff.changes.filter((c) => c.kind !== 'pad-net-changed').length,
    recordCount: reboundGraph.recordCount,
  };
}

export { buildGraph };

function rewriteRecordLine(raw, mutate) {
  const eol = raw.endsWith('\r') ? '\r' : '';
  const body = raw.slice(0, raw.length - 1 - eol.length);
  const k = body.indexOf('||');
  if (k < 0) return raw;
  const shell = JSON.parse(body.slice(0, k));
  const payload = JSON.parse(body.slice(k + 2));
  mutate(shell, payload);
  return `${JSON.stringify(shell)}||${JSON.stringify(payload)}|${eol}`;
}

/**
 * 由编辑器采集到的目标器件包，构造「pin 兼容符号复用」的重绑包：
 * - 符号文档沿用原器件符号的图形与坐标（避免新符号图形不同导致原理图连线错位 / PIN2PAD），
 *   克隆为新文档并改写内部 UUID、标题、PART id 与 Symbol 名；
 * - 器件文档使用目标器件真实属性（厂商/料号/电气参数等），并把 Symbol/SymbolName 指向克隆符号；
 * - 封装文档优先找工程内同名封装；没有同名时复用旧器件已嵌入的同封装文档（pin-to-pin 前提）。
 */
export function preparePinCompatiblePackage({ files, schRel, designator, harvested }) {
  const schFile = files.get(schRel);
  if (!schFile) return { ok: false, reason: `缺少 ${schRel}` };
  const docs = documentsOf(schFile.records, schRel);
  const attrs = attrMaps(schFile.records);
  let comp = null;
  for (const r of schFile.records) {
    if (r.shell.type !== 'COMPONENT') continue;
    const d = attrs.get(r.shell.id)?.get('Designator');
    if (d && String(d.payload.value) === designator) { comp = r; break; }
  }
  if (!comp) return { ok: false, reason: `找不到位号 ${designator}` };
  const oldPartId = comp.payload.partId;
  let oldSymUuid = attrs.get(comp.shell.id)?.get('Symbol')?.payload?.value ?? null;
  if (!oldSymUuid) {
    // 真实工程中有实例只存 Device 属性；符号 UUID 记在嵌入 DEVICE 文档的 META.attributes.Symbol 里。
    const devUuid = attrs.get(comp.shell.id)?.get('Device')?.payload?.value;
    const devDoc = devUuid ? docs.find((d) => d.docType === 'DEVICE' && d.uuid === String(devUuid)) : null;
    const devAttrs = devDoc?.records.find((r) => r.shell.type === 'META')?.payload?.attributes ?? {};
    oldSymUuid = devAttrs.Symbol ?? null;
  }
  let oldSymDoc = oldSymUuid ? docs.find((d) => d.docType === 'SYMBOL' && d.uuid === String(oldSymUuid)) : null;
  if (!oldSymDoc && oldPartId) {
    // 最后按 PART id 在嵌入符号文档里找（实例未写 Symbol 属性、DEVICE 文档属性里也没有时）。
    const samePart = docs.filter((d) => d.docType === 'SYMBOL'
      && d.records.some((r) => r.shell.type === 'PART' && (r.shell.id === oldPartId || r.payload?.title === oldPartId)));
    if (samePart.length === 1) oldSymDoc = samePart[0];
  }
  if (!oldSymDoc) return { ok: false, reason: `找不到位号 ${designator} 的旧符号文档` };
  if (!oldSymUuid) oldSymUuid = oldSymDoc.uuid;
  const oldTitle = oldSymDoc.records.find((r) => r.shell.type === 'META')?.payload?.title ?? '';
  const oldName = oldTitle;
  const newSymUuid = randomBytes(8).toString('hex');
  const newPartId = `${harvested.name}.1`;
  const symbolLines = schFile.records.lines
    .slice(oldSymDoc.records[0].lineNo - 1, oldSymDoc.records[oldSymDoc.records.length - 1].lineNo)
    .map((raw) => rewriteRecordLine(raw, (shell, payload) => {
      if (shell.type === 'DOCHEAD') payload.uuid = newSymUuid;
      if (shell.type === 'META' && payload.title === oldTitle) payload.title = harvested.name;
      if (shell.type === 'PART' && shell.id === oldPartId) {
        shell.id = newPartId;
        if (payload.title === oldPartId) payload.title = newPartId;
      }
      if (payload && typeof payload === 'object' && payload.partId === oldPartId) payload.partId = newPartId;
      if (shell.type === 'ATTR' && payload.key === 'Symbol' && (payload.value === oldTitle || payload.value === oldName)) payload.value = harvested.name;
    }));

  // 封装：优先使用工程内与目标同名的封装文档；否则写入编辑器采集到的目标 FOOTPRINT 文档；
  // 两者都没有时才退回复用旧器件已嵌入的封装文档（同封装 pin-to-pin 前提）。
  const attrTarget = { ...(harvested.deviceAttributes ?? {}) };
  let metaFpName = '';
  try { metaFpName = JSON.parse(attrTarget.FootprintName || '{}').name ?? ''; } catch { /* ignore */ }
  const harvestedFp = harvested.footprintDoc ?? null;
  const targetFpTitle = harvestedFp?.title || metaFpName;
  const titleOf = (d) => d.records.find((r) => r.shell.type === 'META')?.payload?.title ?? '';
  const docLinesIn = (file, d) => file.records.lines.slice(d.records[0].lineNo - 1, d.records[d.records.length - 1].lineNo);
  let fpUuid = null;
  let fpName = '';
  let fpLines = null;
  let fpSource = null;
  if (targetFpTitle) {
    // 同名封装优先取库文档（uuid 不含 '_'）；板上封装文档（uuid 形如 板uuid_实例id）次之，避免把带板级实例后缀的文档塞回原理图。
    const passes = [(d) => !String(d.uuid).includes('_'), () => true];
    for (const accept of passes) {
      if (fpUuid) break;
      for (const [rel, file] of files) {
        if (!/\.(esch2|epcb2)$/i.test(rel)) continue;
        const hit = documentsOf(file.records, rel).find((d) => d.docType === 'FOOTPRINT' && titleOf(d) === targetFpTitle && accept(d));
        if (hit) {
          fpUuid = hit.uuid;
          fpName = titleOf(hit);
          fpLines = docLinesIn(file, hit);
          fpSource = 'existing';
          break;
        }
      }
    }
  }
  const existingUuids = new Set();
  for (const [rel, file] of files) {
    if (!/\.(esch2|epcb2)$/i.test(rel)) continue;
    for (const d of documentsOf(file.records, rel)) if (d.docType === 'FOOTPRINT') existingUuids.add(d.uuid);
  }
  if (!fpUuid && harvestedFp?.lines?.length) {
    fpUuid = harvestedFp.uuid || randomBytes(8).toString('hex');
    if (existingUuids.has(fpUuid)) fpUuid = randomBytes(8).toString('hex');
    fpName = harvestedFp.title || targetFpTitle || '';
    fpLines = harvestedFp.lines.map((raw) => rewriteRecordLine(raw, (shell, payload) => {
      if (shell.type === 'DOCHEAD') payload.uuid = fpUuid;
    }));
    fpSource = 'embedded';
  }
  if (!fpUuid) {
    for (const [rel, file] of files) {
      if (!/\.epcb2$/i.test(rel) || !rel.toLowerCase().startsWith('pcb/')) continue;
      const pcbDocs = documentsOf(file.records, rel);
      const pcbAttrs = attrMaps(file.records);
      const pcbComp = file.records.find((r) => r.shell.type === 'COMPONENT' && String(pcbAttrs.get(r.shell.id)?.get('Designator')?.payload?.value ?? '') === designator);
      const oldFpUuid = pcbComp ? pcbAttrs.get(pcbComp.shell.id)?.get('Footprint')?.payload?.value : null;
      if (!oldFpUuid) continue;
      const candidate = pcbDocs.find((d) => d.docType === 'FOOTPRINT' && d.uuid === oldFpUuid);
      if (candidate) {
        fpUuid = candidate.uuid;
        fpName = titleOf(candidate);
        fpSource = 'reused-old';
        break;
      }
    }
  }
  if (!fpUuid) return { ok: false, reason: `工程内找不到位号 ${designator} 的封装文档` };
  attrTarget.Symbol = newSymUuid;
  attrTarget.Footprint = fpUuid;
  attrTarget.SymbolName = JSON.stringify({ name: harvested.name, uuid: newSymUuid, source: '' });
  attrTarget.FootprintName = JSON.stringify({ name: fpName, uuid: fpUuid, source: '' });

  const devUuid = harvested.deviceUuid;
  const deviceLines = harvested.deviceLines.map((raw) => rewriteRecordLine(raw, (shell, payload) => {
    if (shell.type === 'DOCHEAD') payload.uuid = devUuid;
    if (shell.type === 'META') {
      payload.title = harvested.name;
      payload.attributes = attrTarget;
    }
  }));
  return {
    ok: true,
    pkg: {
      ...harvested,
      symbolUuid: newSymUuid,
      deviceUuid: devUuid,
      footprintUuid: fpUuid,
      footprintLines: fpLines,
      symbolLines,
      deviceLines,
      deviceAttributes: attrTarget,
      partId: newPartId,
      clonedSymbol: { from: oldSymUuid, to: newSymUuid, fromPartId: oldPartId, toPartId: newPartId },
      footprintReuse: fpName,
      footprintSource: fpSource,
    },
  };
}
