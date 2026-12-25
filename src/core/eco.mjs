import { documentsOf, markDirty } from './records.mjs';

function renamedAttribute(value, to) {
  if (typeof value !== 'string' || !value.trim().startsWith('{')) return to;
  const object = JSON.parse(value);
  if (typeof object.name !== 'string') throw new Error('DeviceName 缺少 name，无法安全改写');
  return JSON.stringify({ ...object, name: to });
}

/** 记录级写入：只改型号、料号、值、焊盘号；未改动的行保持原始字节。 */
export function applyAdjudicated(files, adjudication) {
  const changeLog = [];
  const log = (path, entry, kind, reason, meta = {}) => {
    changeLog.push({ path, lineNo: entry.lineNo, kind, before: entry.before, after: entry.after, reason, ...meta });
  };

  for (const rep of adjudication.replacements) {
    const file = files.get(rep.path);
    if (!file) throw new Error(`找不到记录流文件 ${rep.path}`);

    const compRec = file.records.find((r) => r.lineNo === rep.lineNo);
    if (!compRec || compRec.shell.type !== 'COMPONENT') throw new Error(`${rep.path}:${rep.lineNo} 不是 COMPONENT`);
    const attrs = { ...(compRec.payload.attrs ?? {}) };
    let payloadChanged = false;
    // 载荷里的 DeviceName：合成夹具写的是型号名，真实工程可能写 {"name","source","uuid"} JSON；只更新名称部分，库 uuid 留给重绑阶段。
    if (typeof attrs.DeviceName === 'string') {
      const rawDevice = attrs.DeviceName.trim();
      if (rawDevice.startsWith('{')) {
        try {
          const obj = JSON.parse(rawDevice);
          if (obj && typeof obj === 'object' && String(obj.name ?? '') === String(rep.from)) {
            obj.name = rep.to;
            attrs.DeviceName = JSON.stringify(obj);
            payloadChanged = true;
          }
        } catch { /* 非法 JSON：留给复验暴露 */ }
      } else if (attrs.DeviceName === rep.from) {
        attrs.DeviceName = rep.to;
        payloadChanged = true;
      }
    }
    // SymbolName / FootprintName 可能是字符串，也可能是 {name,uuid} JSON 库引用；JSON 引用随重绑切换，不在元数据阶段改名。
    if (typeof attrs.SymbolName === 'string' && !attrs.SymbolName.trim().startsWith('{') && attrs.SymbolName === rep.from) {
      attrs.SymbolName = rep.to;
      payloadChanged = true;
    }
    if (typeof attrs.FootprintName === 'string' && !attrs.FootprintName.trim().startsWith('{')
      && rep.target.footprint && attrs.FootprintName !== rep.target.footprint) {
      attrs.FootprintName = rep.target.footprint;
      payloadChanged = true;
    }
    if (payloadChanged) {
      log(rep.path, markDirty(file, rep.lineNo, { attrs }, `换型 ${rep.from} -> ${rep.to}`), 'schematic-component', rep.reason || '主控/器件换型', { designator: rep.designator });
    }

    // Name 多为 "={Value}" 公式，不同步；其余属性写入确定值。
    const attrValues = {
      'Manufacturer Part': rep.target.manufacturerPart,
      'Supplier Part': rep.target.supplierPart,
      Value: rep.target.value,
      DeviceName: rep.to,
    };
    for (const lineNo of rep.attrLineNos) {
      const rec = file.records.find((r) => r.lineNo === lineNo);
      if (!rec || rec.shell.type !== 'ATTR') continue;
      const next = rec.payload.key === 'DeviceName' ? renamedAttribute(rec.payload.value, rep.to)
        : Object.hasOwn(attrValues, rec.payload.key) ? attrValues[rec.payload.key] : undefined;
      if (next === undefined || String(rec.payload.value) === String(next)) continue;
      log(rep.path, markDirty(file, lineNo, { value: next }, `同步 BOM 属性 ${rec.payload.key}`), 'schematic-bom-attr', rec.payload.key, { designator: rep.designator, field: rec.payload.key });
    }

    applyPcbSide(files, rep, adjudication, changeLog, log);
  }
  return changeLog;
}

function applyPcbSide(files, rep, adjudication, changeLog, log) {
  const remaps = adjudication.pinRemap.filter((p) => p.designator === rep.designator);
  for (const [path, file] of files) {
    if (!path.startsWith('pcb/') && !path.includes('/pcb/')) continue;
    const docs = documentsOf(file.records, path);
    for (const doc of docs) {
      const attrsByParent = new Map();
      for (const rec of doc.records) {
        if (rec.shell.type !== 'ATTR') continue;
        if (!attrsByParent.has(rec.payload.parentId)) attrsByParent.set(rec.payload.parentId, new Map());
        attrsByParent.get(rec.payload.parentId).set(rec.payload.key, rec);
      }
      const currentPcbDeviceName = (parentId) => {
        const amap = attrsByParent.get(parentId);
        const comp = doc.records.find((r) => r.shell.type === 'COMPONENT' && r.shell.id === parentId);
        const raw = typeof comp?.payload?.attrs?.DeviceName === 'string' ? comp.payload.attrs.DeviceName.trim() : '';
        if (raw) {
          if (raw.startsWith('{')) {
            try {
              const obj = JSON.parse(raw);
              if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
            } catch { /* 非法 JSON */ }
            return null;
          }
          return raw;
        }
        const mpn = amap?.get('Manufacturer Part')?.payload?.value;
        return typeof mpn === 'string' && mpn.trim() ? mpn.trim() : null;
      };
      const matchedIds = [];
      for (const [parentId, amap] of attrsByParent) {
        if (amap.get('Designator')?.payload.value !== rep.designator) continue;
        // 工程可能有多张原理图/多块 PCB，位号会重复：只改当前型号与计划 from 一致的那颗。
        const cur = currentPcbDeviceName(parentId);
        if (cur !== null && String(cur) !== String(rep.from)) continue;
        matchedIds.push(parentId);
      }
      // 位号缺失或重复时跳过 PCB 侧写入，由复验判失败并回滚。
      if (matchedIds.length !== 1) continue;
      const matchedId = matchedIds[0];
      for (const rec of doc.records) {
        if (rec.shell.type === 'COMPONENT' && rec.shell.id === matchedId) {
          const attrs = { ...(rec.payload.attrs ?? {}) };
          const rawDevice = typeof attrs.DeviceName === 'string' ? attrs.DeviceName.trim() : '';
          if (rawDevice.startsWith('{')) {
            try {
              const obj = JSON.parse(rawDevice);
              if (obj && typeof obj === 'object') {
                obj.name = rep.to;
                attrs.DeviceName = JSON.stringify(obj);
                log(path, markDirty(file, rec.lineNo, { attrs }, 'PCB 器件名与原理图联动'), 'pcb-component', '三端联动', { designator: rep.designator });
              }
            } catch {
              /* 非法 JSON：跳过，由复验判定未联动 */
            }
          } else if (rawDevice === rep.from) {
            attrs.DeviceName = rep.to;
            log(path, markDirty(file, rec.lineNo, { attrs }, 'PCB 器件名与原理图联动'), 'pcb-component', '三端联动', { designator: rep.designator });
          }
        }
        if (rec.shell.type === 'ATTR' && rec.payload.parentId === matchedId) {
          const next = rec.payload.key === 'Designator' ? null
            : rec.payload.key === 'DeviceName' ? renamedAttribute(rec.payload.value, rep.to)
            : rec.payload.key === 'Value' ? rep.target.value
            : rec.payload.key === 'Supplier Part' ? rep.target.supplierPart
            : rec.payload.key === 'Manufacturer Part' ? rep.target.manufacturerPart : null;
          if (next !== null && String(rec.payload.value) !== String(next)) {
            log(path, markDirty(file, rec.lineNo, { value: next }, `PCB 属性 ${rec.payload.key} 联动`), 'pcb-attr', rec.payload.key, { designator: rep.designator, field: rec.payload.key });
          }
        }
        if (rec.shell.type === 'PAD_NET' && remaps.length) {
          let parts;
          try { parts = JSON.parse(rec.shell.id); } catch { continue; }
          if (!Array.isArray(parts) || parts[0] !== 'PAD_NET') continue;
          // shell.id 为 ["PAD_NET", componentId, padNo, ...]；按 componentId 限定作用域。
          if (String(parts[1]) !== String(matchedId)) continue;
          const hit = remaps.find((m) => String(m.fromPad) === String(parts[2]));
          if (!hit) continue;
          const before = rec.shell.id;
          parts[2] = String(hit.toPad);
          rec.shell = { ...rec.shell, id: JSON.stringify(parts) };
          rec.dirty = true;
          log(path, { lineNo: rec.lineNo, before, after: rec.shell.id }, 'pcb-pad-remap', `信号 ${hit.signal} 焊盘 ${hit.fromPad} -> ${hit.toPad}`, {
            designator: rep.designator, signal: hit.signal, fromPad: String(hit.fromPad), toPad: String(hit.toPad),
          });
        }
      }
    }
  }
}