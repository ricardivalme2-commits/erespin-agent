import { join } from 'node:path';
import { loadProject } from '../core/records.mjs';
import { buildGraph, semanticDiff, displayDevice } from '../core/graph.mjs';
import { assertLocks } from '../core/locks.mjs';
import { formatValidate } from './cli.mjs';

function parsePadId(id) {
  try {
    const parts = JSON.parse(id);
    if (!Array.isArray(parts) || parts[0] !== 'PAD_NET' || parts.length < 3) return null;
    return {
      componentId: String(parts[1]),
      padNo: String(parts[2]),
      rest: parts.slice(3).map(String).join('|'),
    };
  } catch {
    return null;
  }
}

/** 建立「文件 + 位号 + 焊盘号 + 记录尾标识 -> 网络」完整映射，用于精确比对网表。 */
function padNetTable(graph) {
  const designatorByComponent = new Map();
  for (const c of graph.components.values()) {
    if (c.domain === 'pcb') designatorByComponent.set(`${c.path}::${c.id}`, c.designator);
  }
  const table = new Map();
  for (const p of graph.padNets) {
    const parsed = parsePadId(p.id);
    if (!parsed) continue;
    const designator = designatorByComponent.get(`${p.path}::${parsed.componentId}`) ?? parsed.componentId;
    const key = `${p.path}::${designator}::${parsed.padNo}::${parsed.rest}`;
    table.set(key, { net: p.net ?? null, path: p.path, designator, padNo: parsed.padNo, rest: parsed.rest });
  }
  return table;
}

function expectedAfterPadTable(beforeGraph, adjudication) {
  const before = padNetTable(beforeGraph);
  const remaps = adjudication?.pinRemap ?? [];
  const expected = new Map();
  for (const [key, item] of before) {
    const hit = remaps.find((r) => r.designator === item.designator && String(r.fromPad) === item.padNo);
    const padNo = hit ? String(hit.toPad) : item.padNo;
    const nextKey = `${item.path}::${item.designator}::${padNo}::${item.rest}`;
    expected.set(nextKey, { ...item, padNo });
  }
  return expected;
}

/**
 * 完整网表保留检查：比较「器件—焊盘—网络」映射，而不是只比较网络名集合。
 * 预期映射只应用确定性裁决层批准的焊盘重映射；任何额外改网、丢焊盘或错接都会被判失败。
 */
export function checkPadNetMapping(beforeGraph, afterGraph, adjudication) {
  const expected = expectedAfterPadTable(beforeGraph, adjudication);
  const actual = padNetTable(afterGraph);
  const added = [...actual.keys()].filter((k) => !expected.has(k));
  const removed = [...expected.keys()].filter((k) => !actual.has(k));
  const changed = [];
  for (const [key, item] of expected) {
    if (actual.has(key) && actual.get(key).net !== item.net) {
      changed.push({ key, from: item.net, to: actual.get(key).net });
    }
  }
  return { passed: added.length === 0 && removed.length === 0 && changed.length === 0, added, removed, changed, comparedPads: expected.size };
}

/** 裁决层要求的每一处 PAD_NET 重映射都必须恰好执行一次；漏改或重复改都判失败。 */
export function checkPadRemaps(changeLog, adjudication) {
  const expected = adjudication?.pinRemap ?? [];
  const actual = (changeLog ?? []).filter((c) => c.kind === 'pcb-pad-remap');
  const same = (a, e) => a.designator === e.designator && a.signal === e.signal
    && String(a.fromPad) === String(e.fromPad) && String(a.toPad) === String(e.toPad);
  const items = expected.map((e) => {
    const matches = actual.filter((a) => same(a, e));
    return {
      designator: e.designator,
      signal: e.signal,
      fromPad: String(e.fromPad),
      toPad: String(e.toPad),
      applied: matches.length === 1,
      count: matches.length,
    };
  });
  const unexpected = actual.filter((a) => !expected.some((e) => same(a, e)));
  return {
    passed: items.every((i) => i.applied) && unexpected.length === 0,
    items,
    unexpected: unexpected.length,
  };
}

/** BOM 双端校验：原理图与 PCB 的型号、料号、值都必须与目标器件档案一致。 */
export function checkBom(afterGraph, adjudication) {
  const items = [];
  for (const rep of adjudication?.replacements ?? []) {
    const sch = [...afterGraph.components.values()].filter((c) => c.designator === rep.designator && c.domain === 'sch');
    const pcb = [...afterGraph.components.values()].filter((c) => c.designator === rep.designator && c.domain === 'pcb');
    const schComp = sch.length === 1 ? sch[0] : null;
    const pcbComp = pcb.length === 1 ? pcb[0] : null;
    const expected = {
      device: rep.to,
      manufacturerPart: rep.target.manufacturerPart,
      supplierPart: rep.target.supplierPart,
      value: rep.target.value,
    };
    const schActual = schComp ? {
      device: displayDevice(schComp.deviceName),
      manufacturerPart: schComp.manufacturerPart,
      supplierPart: schComp.supplierPart,
      value: schComp.value,
    } : null;
    const pcbActual = pcbComp ? {
      device: displayDevice(pcbComp.deviceName),
      manufacturerPart: pcbComp.manufacturerPart,
      supplierPart: pcbComp.supplierPart,
      value: pcbComp.value,
    } : null;
    const pcbMpnPresent = Boolean(pcbComp) && pcbActual.manufacturerPart != null && String(pcbActual.manufacturerPart).trim() !== '';
    const schOk = Boolean(schComp) && schActual.device === expected.device
      && schActual.manufacturerPart === expected.manufacturerPart
      && schActual.supplierPart === expected.supplierPart
      && schActual.value === expected.value;
    // PCB 端仅校验其记录中实际存在的字段：型号 / 立创编号 / 值必检；厂商料号若 PCB 端提供则一并校验，不凭空声称已校验。
    const pcbOk = Boolean(pcbComp) && pcbActual.device === expected.device
      && pcbActual.supplierPart === expected.supplierPart
      && pcbActual.value === expected.value
      && (!pcbMpnPresent || pcbActual.manufacturerPart === expected.manufacturerPart);
    items.push({
      designator: rep.designator,
      expected,
      sch: { count: sch.length, actual: schActual, ok: schOk, fieldsChecked: ['device', 'manufacturerPart', 'supplierPart', 'value'] },
      pcb: {
        count: pcb.length,
        actual: pcbActual,
        ok: pcbOk,
        fieldsChecked: pcbMpnPresent ? ['device', 'manufacturerPart', 'supplierPart', 'value'] : ['device', 'supplierPart', 'value'],
        manufacturerPartPresent: pcbMpnPresent,
      },
      ok: schOk && pcbOk,
    });
  }
  return {
    passed: items.every((i) => i.ok),
    scope: '原理图端校验型号/厂商料号/立创编号/值；PCB 端必检型号/立创编号/值，PCB 端存在厂商料号时一并校验（不存在时不伪造或声称已校验该字段）',
    items,
  };
}

/**
 * 残留旧器件引用检查（不阻断，仅如实提示）：
 * 工具目前只改记录级元数据，不改器件库文档（partId / Symbol / Device 引用 UUID）。
 * 判定依据是「引用值是否仍与换型前基线相同」或「仍包含旧型号」，因此 UUID 形式的旧引用也能被识别。
 */
export function checkResidualReferences(beforeGraph, afterGraph, adjudication) {
  const items = [];
  for (const rep of adjudication?.replacements ?? []) {
    for (const comp of afterGraph.components.values()) {
      if (comp.designator !== rep.designator) continue;
      const beforeComp = beforeGraph?.components?.get(comp.key);
      for (const field of ['partId', 'symbol', 'device']) {
        const val = comp[field];
        if (typeof val !== 'string' || !val.trim()) continue;
        const unchanged = Boolean(beforeComp) && String(beforeComp[field] ?? '') === val;
        if (unchanged || val.includes(rep.from)) {
          items.push({
            designator: rep.designator,
            domain: comp.domain,
            field,
            value: val,
            targetDevice: rep.to,
            reason: unchanged ? '与换型前基线引用相同' : '仍包含旧型号',
          });
        }
      }
    }
  }
  return {
    passed: items.length === 0,
    blocking: false,
    items,
    note: '仅元数据改名：器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC；本检查不阻断写入。',
  };
}

/**
 * 闭环复验五件事，任何一件不过都不算完成改版：
 *  1. 官方 format validate 校验改版后的每一份记录流；
 *  2. 约束锁定：所有改动都必须在 ECO 授权清单里，且实际写入内容与登记一致；
 *  3. 网表保留：完整「器件—焊盘—网络」映射不增不减、预期重映射之外零变化；
 *  4. 焊盘重映射：裁决层要求的每处 PAD_NET 改号都恰好落实一次；
 *  5. BOM 双端一致：原理图与 PCB 的型号、料号、值与目标器件档案一致。
 */
export function verifyProject({ root, beforeGraph, locks, changeLog, adjudication }) {
  const files = loadProject(root);
  const afterGraph = buildGraph(files);
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const cliValidation = [];
  for (const rel of files.keys()) {
    const r = formatValidate(join(root, rel));
    cliValidation.push({
      file: rel,
      ok: r.ok,
      skipped: Boolean(offline && r.unavailable),
      unavailable: Boolean(r.unavailable),
      errorCount: r.errorCount,
      infoCount: r.infoCount,
      command: r.command,
      errors: r.problems.filter((p) => p.severity === 'error').slice(0, 5),
    });
  }
  const lockCheck = assertLocks(beforeGraph, afterGraph, locks, files, changeLog);
  const diff = semanticDiff(beforeGraph, afterGraph);
  const padNetCheck = checkPadNetMapping(beforeGraph, afterGraph, adjudication);
  const netlistCheck = {
    passed: diff.addedNets.length === 0 && diff.removedNets.length === 0 && padNetCheck.passed,
    addedNets: diff.addedNets,
    removedNets: diff.removedNets,
    padNetCheck,
  };
  const padRemapCheck = checkPadRemaps(changeLog, adjudication);
  const bomCheck = checkBom(afterGraph, adjudication);
  const residualReferenceCheck = checkResidualReferences(beforeGraph, afterGraph, adjudication);
  const cliOk = cliValidation.every((x) => x.ok || x.skipped);
  const passed = cliOk && lockCheck.passed && netlistCheck.passed && padRemapCheck.passed && bomCheck.passed;
  const libraryRebindRequired = residualReferenceCheck.items.length > 0;
  return {
    passed,
    scope: 'metadata-only',
    libraryRebindRequired,
    completionNote: 'passed=true 仅表示记录级元数据改版（型号 / 料号 / 值 / 焊盘号）与闭环复验通过；残留旧器件库引用（partId / Symbol / Device）需在嘉立创EDA中人工重绑并执行 ERC/DRC，不代表完整换型已完成。',
    mode: offline ? 'offline' : 'live',
    cliValidation,
    lockCheck,
    netlistCheck,
    padRemapCheck,
    bomCheck,
    residualReferenceCheck,
    semanticDiff: diff,
    afterGraph,
  };
}