import { documentsOf, markDirty } from './records.mjs';

/**
 * 记录级精准写入：只改型号 / 料号 / 值 / 焊盘号，绝不重建工程。
 * 未改动的行保持原始字节，因此 git diff 里能逐行看懂这次改版。
 */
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
    attrs.DeviceName = rep.to;
    // SymbolName 在真实工程里通常是符号库引用名，不等于器件型号；只有它原本就等于旧型号时才同步改名，避免误改符号库引用。
    if (attrs.SymbolName === rep.from) attrs.SymbolName = rep.to;
    if (attrs.FootprintName && rep.target.footprint && attrs.FootprintName !== rep.target.footprint) {
      attrs.FootprintName = rep.target.footprint;
    }
    log(rep.path, markDirty(file, rep.lineNo, { attrs }, `换型 ${rep.from} -> ${rep.to}`), 'schematic-component', rep.reason || '主控/器件换型', { designator: rep.designator });

    // 只同步确定性的 BOM 属性；Name 往往是 "={Value}" 这类动态公式，不能覆写成硬编码型号。
    const attrValues = {
      'Manufacturer Part': rep.target.manufacturerPart,
      'Supplier Part': rep.target.supplierPart,
      Value: rep.target.value,
      DeviceName: rep.to,
    };
    for (const lineNo of rep.attrLineNos) {
      const rec = file.records.find((r) => r.lineNo === lineNo);
      if (!rec || rec.shell.type !== 'ATTR') continue;
      const next = attrValues[rec.payload.key];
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
      const matchedIds = [];
      for (const [parentId, amap] of attrsByParent) {
        if (amap.get('Designator')?.payload.value === rep.designator) matchedIds.push(parentId);
      }
      // 位号缺失或重复都不猜测：跳过 PCB 侧写入，让复验的 BOM/PCB 双端校验判定失败并回滚。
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
              /* 非法 JSON 不猜测格式，留给复验判定 PCB 未联动并回滚 */
            }
          } else if (rawDevice === rep.from) {
            attrs.DeviceName = rep.to;
            log(path, markDirty(file, rec.lineNo, { attrs }, 'PCB 器件名与原理图联动'), 'pcb-component', '三端联动', { designator: rep.designator });
          }
        }
        if (rec.shell.type === 'ATTR' && rec.payload.parentId === matchedId) {
          const next = rec.payload.key === 'Designator' ? null
            : rec.payload.key === 'Value' ? rep.target.value
            : rec.payload.key === 'Supplier Part' ? rep.target.supplierPart : null;
          if (next !== null && String(rec.payload.value) !== String(next)) {
            log(path, markDirty(file, rec.lineNo, { value: next }, `PCB 属性 ${rec.payload.key} 联动`), 'pcb-attr', rec.payload.key, { designator: rep.designator, field: rec.payload.key });
          }
        }
        if (rec.shell.type === 'PAD_NET' && remaps.length) {
          let parts;
          try { parts = JSON.parse(rec.shell.id); } catch { continue; }
          if (!Array.isArray(parts) || parts[0] !== 'PAD_NET') continue;
          // PAD_NET 的 shell.id 结构为 ["PAD_NET", componentId, padNo, ...]：必须同时校验归属器件，避免误改同编号焊盘的其他器件。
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