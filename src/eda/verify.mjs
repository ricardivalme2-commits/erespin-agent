import { join } from 'node:path';
import { loadProject } from '../core/records.mjs';
import { buildGraph, semanticDiff, displayDevice } from '../core/graph.mjs';
import { assertLocks } from '../core/locks.mjs';
import { formatValidate } from './cli.mjs';
import { buildEditorDrcReport, collectEditorDrc } from './drc.mjs';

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

/** 建立「文件 + 位号 + 焊盘号 + 记录尾标识 -> 网络」映射。 */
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

/** 网表保留检查：比对「器件—焊盘—网络」映射，预期映射只应用裁决批准的焊盘重映射。 */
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

/** 每处 PAD_NET 重映射必须恰好执行一次。 */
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

/**
 * BOM 校验：原理图与 PCB 的字段与目标器件档案比对。
 * - 基线里不存在的字段（如部分工程无 Value）不强行要求；
 * - 真实工程可能有多块 PCB，同一位号要在每块板上逐一核对；
 * - 只存 Device UUID、没有名称属性的实例，记录级阶段没有可写的型号字段：
 *   开启 allowPendingRebind（计划执行 --rebind-library）时该项记为 pendingRebind，由重绑阶段写入新 DEVICE 文档后满足；
 *   未开启重绑时仍判失败。
 */
export function checkBom(afterGraph, adjudication, beforeGraph = null, options = {}) {
  const { allowPendingRebind = false } = options;
  const items = [];
  const hasValue = (v) => v !== null && v !== undefined && String(v).trim() !== '';
  for (const rep of adjudication?.replacements ?? []) {
    const sch = [...afterGraph.components.values()].filter((c) => c.designator === rep.designator && c.domain === 'sch');
    const pcb = [...afterGraph.components.values()].filter((c) => c.designator === rep.designator && c.domain === 'pcb');
    const schComp = sch.length === 1 ? sch[0] : null;
    const schBase = beforeGraph
      ? ([...beforeGraph.components.values()].find((c) => c.designator === rep.designator && c.domain === 'sch') ?? null)
      : null;
    const findPcbBase = (comp) => {
      if (!beforeGraph) return null;
      return beforeGraph.components.get(comp.key)
        ?? [...beforeGraph.components.values()].find((c) => c.domain === 'pcb' && c.designator === rep.designator && c.path === comp.path && String(c.id) === String(comp.id))
        ?? null;
    };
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
    // 基线该端存在该字段才要求改后与目标档案一致；基线本来没有的字段不凭空要求。
    const namesMatch = (c) => (c?.explicitDeviceNames ?? []).every((name) => name === expected.device);
    const schFields = ['device'];
    if (!schBase || hasValue(schBase.manufacturerPart)) schFields.push('manufacturerPart');
    if (!schBase || hasValue(schBase.supplierPart)) schFields.push('supplierPart');
    if (!schBase || hasValue(schBase.value)) schFields.push('value');
    const match = (actual, fields) => Boolean(actual) && fields.every((f) => String(actual[f] ?? '') === String(expected[f] ?? ''));
    let schOk = Boolean(schComp) && namesMatch(schComp) && match(schActual, schFields);
    let schPendingRebind = false;
    if (!schOk && allowPendingRebind && schComp && schBase && !schBase.deviceNameWritable) {
      const restOk = match(schActual, schFields.filter((f) => f !== 'device'));
      const unchanged = String(displayDevice(schComp.deviceName)) === String(displayDevice(schBase.deviceName));
      if (restOk && unchanged) { schPendingRebind = true; schOk = true; }
    }

    const pcbItems = [];
    for (const comp of pcb) {
      const base = findPcbBase(comp);
      const fieldsChecked = ['device'];
      if (base && hasValue(base.manufacturerPart)) fieldsChecked.push('manufacturerPart');
      if (base && hasValue(base.supplierPart)) fieldsChecked.push('supplierPart');
      if (base && hasValue(base.value)) fieldsChecked.push('value');
      if (!base) fieldsChecked.push('supplierPart', 'value');
      const actual = {
        device: displayDevice(comp.deviceName),
        manufacturerPart: comp.manufacturerPart,
        supplierPart: comp.supplierPart,
        value: comp.value,
      };
      let ok = namesMatch(comp) && match(actual, fieldsChecked);
      let pendingRebind = false;
      if (!ok && allowPendingRebind && base && !base.deviceNameWritable) {
        const restOk = match(actual, fieldsChecked.filter((f) => f !== 'device'));
        const unchanged = String(displayDevice(comp.deviceName)) === String(displayDevice(base.deviceName));
        if (restOk && unchanged) { pendingRebind = true; ok = true; }
      }
      pcbItems.push({
        path: comp.path, id: comp.id, key: comp.key, actual, names: comp.explicitDeviceNames, ok, pendingRebind,
        fieldsChecked, manufacturerPartPresent: fieldsChecked.includes('manufacturerPart'),
      });
    }
    const pcbOk = pcb.length > 0 && pcbItems.every((x) => x.ok);
    const pcbPendingRebind = pcbItems.some((x) => x.pendingRebind);
    const pcbFirst = pcbItems[0] ?? null;
    const pcbSummary = {
      count: pcb.length,
      actual: pcb.length === 1 ? pcbFirst.actual : null,
      ok: pcbOk,
      fieldsChecked: pcbFirst?.fieldsChecked ?? ['device'],
      manufacturerPartPresent: pcbItems.length > 0 ? pcbItems.every((x) => x.manufacturerPartPresent) : false,
      pendingRebind: pcbPendingRebind,
      items: pcbItems,
    };
    const pendingRebind = schPendingRebind || pcbPendingRebind;
    items.push({
      designator: rep.designator,
      expected,
      sch: { count: sch.length, actual: schActual, ok: schOk, fieldsChecked: schFields, pendingRebind: schPendingRebind },
      pcb: pcbSummary,
      ok: schOk && pcbOk,
      pendingRebind,
    });
  }
  const pendingRebind = items.some((i) => i.pendingRebind);
  return {
    passed: items.every((i) => i.ok),
    pendingRebind,
    pendingNote: pendingRebind
      ? '部分位号在基线中只存 Device UUID、没有可写的名称/BOM 属性，记录级阶段无法改名；需由 --rebind-library 写入目标 DEVICE 文档后更新名称。'
      : null,
    scope: '按基线实际存在的字段校验：原理图型号必检，厂商料号/立创编号/值存在则校验；PCB 每块板均必检型号，立创编号/值/厂商料号存在则校验',
    items,
  };
}

/**
 * 检查残留旧器件引用（不阻断）：只改记录级元数据，器件库引用 UUID 不会随之更新。
 * 引用值与基线相同或仍包含旧型号时记为残留。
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
    note: items.length
      ? '器件库引用（partId / Symbol / Device UUID）未随换型更新，需在嘉立创EDA中重新绑定目标器件库并执行 ERC/DRC。'
      : '换型位号的 partId、Symbol、Device 引用均已指向目标器件或新文档，没有残留旧器件引用。',
  };
}

function problemSignature(p) {
  return `${p.code ?? ''}|${p.type ?? ''}|${p.field ?? ''}|${p.message ?? ''}`;
}

/**
 * 采集改版前的官方 format validate 结果作为基线。
 * 真实工程常由旧版本编辑器保存，最新校验器会对既有旧字段报 SCHEMA_REQUIRED 等存量错误；
 * 复验只把「改版后新出现的 error」视为失败，存量问题原样继承并如实报告。
 */
export function collectFormatBaseline(root, files, { allowMissing = false } = {}) {
  const map = new Map();
  for (const rel of files.keys()) {
    const r = formatValidate(join(root, rel));
    map.set(rel, {
      available: !r.unavailable, allowMissing: allowMissing && r.missingClient === true,
      envelopeOk: Boolean(r.envelopeOk),
      validatorOk: r.validatorOk,
      errorCount: r.errorCount,
      errorSignatures: r.problems.filter((p) => p.severity === 'error').map(problemSignature),
      infoCount: r.infoCount,
    });
  }
  return map;
}

export function validateFile(root, rel, baseline) {
  const r = formatValidate(join(root, rel));
  const base = baseline?.get?.(rel) ?? null;
  if (r.unavailable) {
    return {
      file: rel, ok: false, skipped: process.env.ERESPIN_OFFLINE === '1' || (base?.allowMissing === true && r.missingClient === true),
      unavailable: true, reason: r.missingClient ? '找不到 EDA CLI，仅可完成元数据检查' : r.reason,
      errorCount: 0, infoCount: 0, command: r.command, errors: [],
    };
  }
  if (!base || !base.available) {
    return {
      file: rel, ok: r.ok, skipped: false, unavailable: false, envelopeOk: Boolean(r.envelopeOk),
      validatorOk: r.validatorOk, errorCount: r.errorCount, infoCount: r.infoCount,
      command: r.command, errors: r.problems.filter((p) => p.severity === 'error').slice(0, 5),
    };
  }
  // 多重集差：改后 error 中扣除基线已有的同签名项后仍剩余的即为新增错误。
  const remaining = [...base.errorSignatures];
  const newErrors = [];
  for (const p of r.problems.filter((x) => x.severity === 'error')) {
    const sig = problemSignature(p);
    const idx = remaining.indexOf(sig);
    if (idx >= 0) remaining.splice(idx, 1);
    else newErrors.push(p);
  }
  const envelopeOk = Boolean(r.envelopeOk);
  return {
    file: rel,
    ok: envelopeOk && newErrors.length === 0,
    skipped: false,
    unavailable: false,
    envelopeOk,
    validatorOk: r.validatorOk,
    errorCount: r.errorCount,
    baselineErrorCount: base.errorCount,
    inheritedErrorCount: r.errorCount - newErrors.length,
    newErrorCount: newErrors.length,
    newErrors: newErrors.slice(0, 5),
    resolvedErrorCount: remaining.length,
    infoCount: r.infoCount,
    command: r.command,
    errors: newErrors.slice(0, 5),
  };
}

/** 复验：官方格式校验（相对基线增量）、逐行授权核对、网表保留、焊盘重映射落实、BOM 一致性、可选编辑器 ERC/DRC 增量检查。 */
export async function verifyProject({ root, beforeGraph, locks, changeLog, adjudication, editorCheck = false, editorDrcBaseline = null, cliBaseline = null, allowPendingNetlistSync = false }) {
  const files = loadProject(root);
  const afterGraph = buildGraph(files);
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const cliValidation = [];
  for (const rel of files.keys()) cliValidation.push(validateFile(root, rel, cliBaseline));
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
  const bomCheck = checkBom(afterGraph, adjudication, beforeGraph, { allowPendingRebind: allowPendingNetlistSync });
  const residualReferenceCheck = checkResidualReferences(beforeGraph, afterGraph, adjudication);

  let editorDrc = buildEditorDrcReport({ enabled: false });
  if (editorCheck) {
    if (offline) {
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: { skipped: true, reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器 ERC/DRC' }, after: null });
    } else if (!editorDrcBaseline || editorDrcBaseline.available === false || editorDrcBaseline.ran === false) {
      // 基线不可用（离线/无客户端 → skipped）或基线调用失败（ran:false）都在 buildEditorDrcReport 里区分：失败判 passed=false。
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: editorDrcBaseline ?? { skipped: true, reason: '未获取到基线 DRC' }, after: null });
    } else {
      const afterDrc = collectEditorDrc(root, afterGraph, { offline });
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: editorDrcBaseline, after: afterDrc, replacements: adjudication?.replacements ?? [], allowPendingNetlistSync });
    }
  }
  // 启用了编辑器检查但调用超时/失败（passed=false）必须阻断复验；只有离线或编辑器不可用（skipped、passed=null）才不阻断。
  const editorDrcGate = editorDrc.passed !== false;
  const cliOk = cliValidation.every((x) => x.ok || x.skipped);
  const passed = cliOk && lockCheck.passed && netlistCheck.passed && padRemapCheck.passed && bomCheck.passed && editorDrcGate;
  const libraryRebindRequired = residualReferenceCheck.items.length > 0;
  return {
    passed,
    scope: 'metadata-only',
    libraryRebindRequired,
    completionNote: 'passed=true 表示记录级元数据改动与复验通过，不代表换型完成；器件库引用需重绑（--rebind-library）并执行 ERC/DRC。',
    mode: offline ? 'offline' : 'live',
    cliValidation,
    lockCheck,
    netlistCheck,
    padRemapCheck,
    bomCheck,
    residualReferenceCheck,
    editorDrc,
    semanticDiff: diff,
    afterGraph,
  };
}
