import { createHash } from 'node:crypto';
import { documentsOf } from './records.mjs';

export const hash = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

const SCH_TYPES = new Set(['SCH_PAGE']);
const PCB_TYPES = new Set(['PCB', 'PCB_PAGE', 'BOARD']);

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

/** 从记录流构建工程语义图：器件 / 属性 / 网络 / 板框 / 不可变几何。 */
export function buildGraph(files) {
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
          const designator = get('Designator') ?? rec.shell.id;
          // 位号不唯一时（同一文件重复位号）不得静默覆盖：按器件 ID 区分，必要时再带行号。
          const baseKey = `${path}::${designator}::${rec.shell.id}`;
          const key = graph.components.has(baseKey) ? `${baseKey}::${rec.lineNo}` : baseKey;
          graph.components.set(key, {
            key,
            path,
            lineNo: rec.lineNo,
            id: rec.shell.id,
            designator,
            partId: rec.payload.partId ?? null,
            deviceName: rec.payload.attrs?.DeviceName ?? get('Device') ?? null,
            footprint: rec.payload.attrs?.FootprintName ?? get('Footprint') ?? null,
            symbol: get('Symbol'),
            device: get('Device'),
            manufacturerPart: get('Manufacturer Part'),
            supplierPart: get('Supplier Part'),
            value: get('Value'),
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
          graph.geometry.push({ path, lineNo: rec.lineNo, type: t, hash: hash(rec.raw) });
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

/** 交给大模型的工程摘要：只含结构化事实，不灌入整份记录流，避免撑爆上下文。 */
/** 给模型/人看的摘要：把 PCB 域内嵌的器件对象 JSON 还原成纯型号，避免被误当作型号引用。仅影响呈现，不改动 graph 原始数据。 */
export function displayDevice(value) {
  const text = String(value ?? '').trim();
  if (!text.startsWith('{')) return text;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  } catch { /* 非 JSON，原样呈现 */ }
  return text;
}

export function projectSummary(graph, maxComponents = 60) {
  const components = [...graph.components.values()].slice(0, maxComponents).map((c) => ({
    designator: c.designator,
    domain: c.domain,
    device: displayDevice(c.deviceName),
    value: c.value,
    footprint: c.footprint,
    mpn: c.manufacturerPart,
    lcsc: c.supplierPart,
    partId: c.partId,
  }));
  return {
    sourceFiles: graph.sourceFiles,
    recordCount: graph.recordCount,
    documents: graph.documents,
    componentCount: graph.components.size,
    components,
    netNames: [...graph.nets].sort(),
    padNetCount: graph.padNets.length,
    boardOutlineCount: graph.outlines.length,
    geometryRecordCount: graph.geometry.length,
  };
}

const WATCHED = ['deviceName', 'value', 'manufacturerPart', 'supplierPart', 'footprint', 'partId', 'symbol', 'device'];

/** 语义级差异：看得懂「换了哪颗料」，而不只是哪一行 JSON 变了。 */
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
