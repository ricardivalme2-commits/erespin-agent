import { createHash } from 'node:crypto';
import { documentsOf } from './records.mjs';

export const hash = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

const SCH_TYPES = new Set(['SCH_PAGE']);
const PCB_TYPES = new Set(['PCB', 'PCB_PAGE', 'BOARD']);

function nonEmpty(v) {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t === '' ? null : v;
}

/** 原理图/PCB 的 COMPONENT 载荷里也带一份 attrs（如 DeviceName）；仅作首选来源。 */
function payloadAttr(rec, key) {
  const v = rec.payload?.attrs?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

function attrMap(records) {
  const byParent = new Map();
  for (const rec of records) {
    if (rec.shell.type !== 'ATTR') continue;
    const key = rec.payload.parentId ?? rec.payload.partId ?? '_';
    if (!byParent.has(key)) byParent.set(key, new Map());
    byParent.get(key).set(rec.payload.key, { value: rec.payload.value, lineNo: rec.lineNo, payload: rec.payload });
  }
  return byParent;
}

/** 嵌入 DEVICE 文档标题索引：真实工程中 COMPONENT 可能只存 Device UUID（无 DeviceName/Manufacturer Part 属性）。 */
function deviceTitleIndex(files) {
  const titles = new Map();
  for (const [path, file] of files) {
    for (const doc of documentsOf(file.records, path)) {
      if (doc.docType !== 'DEVICE') continue;
      const meta = doc.records.find((r) => r.shell.type === 'META')?.payload;
      const title = meta?.title;
      const value = nonEmpty(meta?.attributes?.Value);
      if (value) titles.set(`${path}::${doc.uuid}::value`, value);
      if (typeof title === 'string' && title.trim()) titles.set(`${path}::${doc.uuid}`, title.trim());
    }
  }
  return titles;
}

function resolveDeviceName(raw, path, titles) {
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  if (/^[0-9a-f]{16,32}$/i.test(text)) {
    const hit = titles.get(`${path}::${text}`);
    if (hit) return hit;
  }
  return raw;
}

/** 从记录流构建工程语义图：器件 / 属性 / 网络 / 板框 / 不可变几何。 */
export function buildGraph(files) {
  const deviceTitles = deviceTitleIndex(files);
  const graph = {
    documents: [],
    components: new Map(),
    nets: new Set(),
    padNets: [],
    outlines: [],
    geometry: [],
    recordCount: 0,
    sourceFiles: [...files.keys()].sort(),
  };

  for (const [path, file] of files) {
    graph.recordCount += file.records.length;
    const docs = documentsOf(file.records, path);
    for (const doc of docs) {
      graph.documents.push({ path, docType: doc.docType, uuid: doc.uuid, records: doc.records.length });
      const isSch = SCH_TYPES.has(doc.docType);
      const isPcb = PCB_TYPES.has(doc.docType);
      const attrs = attrMap(doc.records);

      for (const rec of doc.records) {
        const t = rec.shell.type;
        if (t === 'COMPONENT') {
          const a = attrs.get(rec.shell.id) ?? new Map();
          const get = (k) => a.get(k)?.value ?? null;
          const designator = get('Designator');
          // 真实工程里 COMPONENT 也用于图框、电源符号等非位号图元（没有 Designator 属性），不计入器件集合。
          if (designator === null || String(designator).trim() === '') continue;
          const explicitName = nonEmpty(payloadAttr(rec, 'DeviceName')) ?? nonEmpty(get('DeviceName')) ?? nonEmpty(get('Manufacturer Part'));
          const rawDeviceName = explicitName ?? nonEmpty(get('Device')) ?? null;
          // 真实工程里载荷 DeviceName 可能是 {"name","source","uuid"} JSON；只存 Device UUID 时按同文件嵌入的 DEVICE 文档标题还原。
          const deviceName = resolveDeviceName(rawDeviceName, path, deviceTitles);
          // 元数据阶段可写的名称字段（载荷 DeviceName / ATTR DeviceName / ATTR Manufacturer Part）；只存 Device UUID 的实例需靠重绑库文档改名。
          const deviceNameWritable = Boolean(explicitName);
          // 键里带器件 ID；位号重复时再加行号区分。
          const baseKey = `${path}::${String(designator).trim()}::${rec.shell.id}`;
          const key = graph.components.has(baseKey) ? `${baseKey}::${rec.lineNo}` : baseKey;
          graph.components.set(key, {
            key,
            path,
            lineNo: rec.lineNo,
            id: rec.shell.id,
            designator: String(designator).trim(),
            partId: rec.payload.partId ?? null,
            deviceName,
            deviceNameWritable,
            footprint: displayFootprintName(rec.payload.attrs?.FootprintName ?? get('Footprint') ?? null),
            footprintRef: get('Footprint') ?? null,
            symbol: get('Symbol'),
            device: get('Device'),
            manufacturerPart: get('Manufacturer Part'),
            supplierPart: get('Supplier Part'),
            // 分开保留实例与库默认值，避免把未写入的默认值当成 BOM 实例字段。
            value: get('Value'),
            libraryValue: deviceTitles.get(`${path}::${get('Device')}::value`) ?? null,
            explicitDeviceNames: [payloadAttr(rec, 'DeviceName'), get('DeviceName')].filter(nonEmpty).map(displayDevice),
            x: rec.payload.x ?? null,
            y: rec.payload.y ?? null,
            rotation: rec.payload.rotation ?? rec.payload.angle ?? null,
            attrLineNos: [...a.values()].map((v) => v.lineNo),
            domain: isSch ? 'sch' : isPcb ? 'pcb' : 'other',
          });
        } else if (t === 'NET') {
          const name = netNameFromId(rec.shell.id) ?? rec.payload.name;
          if (name) graph.nets.add(name);
        } else if (t === 'PAD_NET') {
          graph.padNets.push({ path, lineNo: rec.lineNo, id: rec.shell.id, net: rec.payload.padNet });
          if (rec.payload.padNet) graph.nets.add(rec.payload.padNet);
        } else if (t === 'POLY' && rec.payload.layerId === 11) {
          graph.outlines.push({ path, lineNo: rec.lineNo, pathData: rec.payload.path });
        } else if (['WIRE', 'LINE', 'ARC', 'POLY', 'VIA', 'PAD', 'RULE', 'LAYER'].includes(t)) {
          // docType 用于区分图页/板级几何与嵌入库文档（SYMBOL / FOOTPRINT）内部的图形。
          graph.geometry.push({ path, lineNo: rec.lineNo, type: t, docType: doc.docType, hash: hash(rec.raw) });
        }
      }
    }
  }
  return graph;
}

export function netNameFromId(id) {
  if (typeof id !== 'string' || !id.trim().startsWith('[')) return null;
  try {
    const arr = JSON.parse(id);
    return Array.isArray(arr) && arr[0] === 'NET' ? arr[1] : null;
  } catch {
    return null;
  }
}

/** 载荷 FootprintName 可能是库引用 JSON；展示与语义比较取其中名称，引用 UUID 另存 footprintRef。 */
function displayFootprintName(value) {
  if (typeof value !== 'string') return value ?? null;
  const text = value.trim();
  if (!text.startsWith('{')) return value;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  } catch { /* 非 JSON，原样呈现 */ }
  return value;
}

/** 器件名可能是 PCB 域内嵌的对象 JSON，取其 name 字段做展示。 */
export function displayDevice(value) {
  const text = String(value ?? '').trim();
  if (!text.startsWith('{')) return text;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  } catch { /* 非 JSON，原样呈现 */ }
  return text;
}

export function projectSummary(graph, maxComponents = 400) {
  const all = [...graph.components.values()];
  // 模型只需要原理图器件（PCB 侧是同一批位号的重复实例）；超大工程按上限截断并标记。
  const schematic = all.filter((c) => c.domain === 'sch');
  const listed = schematic.length ? schematic : all;
  const components = listed.slice(0, maxComponents).map((c) => ({
    designator: c.designator,
    device: displayDevice(c.deviceName),
    value: c.value,
    footprint: c.footprint,
    mpn: c.manufacturerPart,
    lcsc: c.supplierPart,
    partId: c.partId,
  }));
  // 文档清单只保留图页/板级文档；嵌入的库文档按类型汇总数量，避免把 5 万行记录流的元数据塞进提示词。
  const documentCounts = {};
  for (const d of graph.documents) documentCounts[d.docType] = (documentCounts[d.docType] ?? 0) + 1;
  const pages = graph.documents.filter((d) => ['SCH_PAGE', 'PCB', 'PANEL'].includes(d.docType));
  return {
    sourceFiles: graph.sourceFiles,
    recordCount: graph.recordCount,
    documents: pages,
    documentCounts,
    componentCount: graph.components.size,
    schematicComponentCount: schematic.length,
    pcbComponentCount: all.filter((c) => c.domain === 'pcb').length,
    componentsTruncated: listed.length > maxComponents,
    components,
    netNames: [...graph.nets].sort(),
    padNetCount: graph.padNets.length,
    boardOutlineCount: graph.outlines.length,
    geometryRecordCount: graph.geometry.length,
  };
}

const WATCHED = ['deviceName', 'value', 'manufacturerPart', 'supplierPart', 'footprint', 'footprintRef', 'partId', 'symbol', 'device'];

/** 语义级差异：按器件字段、网络集合、焊盘-网络映射比对。 */
export function semanticDiff(before, after) {
  const changes = [];
  const keys = new Set([...before.components.keys(), ...after.components.keys()]);
  for (const key of keys) {
    const a = before.components.get(key);
    const b = after.components.get(key);
    if (!a) { changes.push({ kind: 'component-added', key, designator: b.designator }); continue; }
    if (!b) { changes.push({ kind: 'component-removed', key, designator: a.designator }); continue; }
    for (const field of WATCHED) {
      if (String(a[field] ?? '') !== String(b[field] ?? '')) {
        changes.push({ kind: 'component-changed', key, designator: a.designator, field, from: a[field], to: b[field] });
      }
    }
    for (const field of ['x', 'y', 'rotation']) {
      if (String(a[field]) !== String(b[field])) {
        changes.push({ kind: 'geometry-changed', key, designator: a.designator, field, from: a[field], to: b[field] });
      }
    }
  }
  const addedNets = [...after.nets].filter((n) => !before.nets.has(n));
  const removedNets = [...before.nets].filter((n) => !after.nets.has(n));
  const beforePad = new Map(before.padNets.map((p) => [`${p.path}:${p.lineNo}`, p.net]));
  for (const p of after.padNets) {
    const k = `${p.path}:${p.lineNo}`;
    if (beforePad.get(k) !== p.net) {
      changes.push({ kind: 'pad-net-changed', path: p.path, lineNo: p.lineNo, from: beforePad.get(k) ?? null, to: p.net });
    }
  }
  return { changes, addedNets, removedNets, changedCount: changes.length };
}
