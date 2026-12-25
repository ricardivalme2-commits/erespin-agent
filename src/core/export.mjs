import { canonicalDeviceName, railCapacitors, parseRailVoltage, withinSupply } from './pinmap.mjs';

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const sortDesignators = (list) => [...list].sort((a, b) => collator.compare(a, b));

/** Markdown 表格单元格：空值显示为 —，转义管道符并压平换行，避免破坏表格列。 */
function mdCell(v) {
  if (v === null || v === undefined) return '—';
  return String(v).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function clean(v) {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t === '' ? null : t;
}

/** 器件名可能是 {"name","source","uuid"} JSON；name 为空时返回 null，交给另一侧记录或 MPN 兜底。 */
function deviceNameOf(v) {
  const text = clean(v);
  if (!text) return null;
  if (!text.startsWith('{')) return text;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
    return null;
  } catch {
    return text;
  }
}

/** 原理图/PCB 的 footprint 字段有时是内部文档 UUID（如 16 位 hex 或 a_b）而不是可读封装名；此类内部引用不作为封装名展示。 */
function readableFootprint(domain, value) {
  const text = clean(value);
  if (!text) return null;
  if (/^[0-9a-f]{16}(?:_[0-9a-f]{16})?$/i.test(text)) return null;
  return text;
}

function context(profiles) {
  const devices = profiles?.devices ?? {};
  const substitutions = profiles?.compatibleSubstitutions ?? [];
  const sources = profiles?.sources ?? {};
  return { devices, substitutions, sources };
}

function profileOf(profiles, name) {
  if (!name) return { key: null, profile: null };
  const key = canonicalDeviceName(profiles, name);
  return { key, profile: key ? profiles.devices[key] : null };
}

function referenceUrl(profiles, key, supplierPart) {
  if (key && profiles.sources && profiles.sources[key]) return profiles.sources[key];
  if (supplierPart && /^C\d+$/i.test(supplierPart)) {
    return `https://www.lcsc.com/product-detail/${supplierPart.toUpperCase()}.html`;
  }
  return null;
}

/**
 * 材料清单：合并原理图与 PCB 同一 位号的字段（原理图优先），给出档案登记状态、可选替代与手册/商城链接。
 * 只读工程数据与离线档案，不推断工程里没有填写的参数；缺项照实列出。
 */
export function buildMaterialList(graph, profiles) {
  const { substitutions } = context(profiles);
  const merged = new Map();
  for (const c of graph.components.values()) {
    if (!c.designator) continue;
    let item = merged.get(c.designator);
    if (!item) {
      item = {
        designator: c.designator,
        sch: null,
        pcb: null,
        schFields: {},
        pcbFields: {},
      };
      merged.set(c.designator, item);
    }
    const fields = {
      name: deviceNameOf(c.deviceName),
      value: clean(c.value) ?? clean(c.libraryValue),
      footprint: readableFootprint(c.domain, c.footprint),
      manufacturerPart: clean(c.manufacturerPart),
      supplierPart: clean(c.supplierPart),
    };
    if (c.domain === 'sch') {
      item.sch = { path: c.path, lineNo: c.lineNo };
      for (const [k, v] of Object.entries(fields)) {
        if (!item.schFields[k] && v) item.schFields[k] = v;
      }
    } else if (c.domain === 'pcb') {
      item.pcb = { path: c.path, lineNo: c.lineNo };
      for (const [k, v] of Object.entries(fields)) {
        if (!item.pcbFields[k] && v) item.pcbFields[k] = v;
      }
    }
  }

  const items = [];
  for (const item of merged.values()) {
    const pick = (k) => item.schFields[k] ?? item.pcbFields[k] ?? null;
    const manufacturerPart = pick('manufacturerPart');
    const name = pick('name') ?? manufacturerPart;
    const supplierPart = pick('supplierPart');
    const { key, profile } = profileOf(profiles, name);
    const alternatives = key
      ? substitutions.filter((s) => s.from === key).map((s) => s.to)
      : [];
    items.push({
      designator: item.designator,
      name,
      value: pick('value'),
      footprint: pick('footprint'),
      manufacturerPart,
      supplierPart,
      profileKey: key,
      profileRegistered: Boolean(profile),
      category: profile?.family ?? null,
      package: profile?.package ?? null,
      alternatives,
      referenceUrl: referenceUrl(profiles, key, supplierPart),
      presentIn: [item.sch ? 'sch' : null, item.pcb ? 'pcb' : null].filter(Boolean),
      locations: {
        sch: item.sch,
        pcb: item.pcb,
      },
    });
  }
  items.sort((a, b) => collator.compare(a.designator, b.designator));

  const groups = new Map();
  for (const item of items) {
    const key = [item.manufacturerPart ?? item.name ?? '', item.value ?? '', item.footprint ?? ''].join('|');
    if (!groups.has(key)) {
      groups.set(key, {
        name: item.name,
        manufacturerPart: item.manufacturerPart,
        value: item.value,
        footprint: item.footprint,
        supplierPart: item.supplierPart,
        profileRegistered: item.profileRegistered,
        quantity: 0,
        designators: [],
      });
    }
    const g = groups.get(key);
    g.quantity += 1;
    if (!g.supplierPart && item.supplierPart) g.supplierPart = item.supplierPart;
    if (item.profileRegistered) g.profileRegistered = true;
    g.designators.push(item.designator);
  }
  const grouped = [...groups.values()]
    .map((g) => ({ ...g, designators: sortDesignators(g.designators) }))
    .sort((a, b) => {
      const ka = `${a.manufacturerPart ?? a.name ?? ''}|${a.value ?? ''}|${a.footprint ?? ''}`;
      const kb = `${b.manufacturerPart ?? b.name ?? ''}|${b.value ?? ''}|${b.footprint ?? ''}`;
      return collator.compare(ka, kb);
    });

  const missing = {
    value: items.filter((i) => !i.value).map((i) => i.designator),
    footprint: items.filter((i) => !i.footprint).map((i) => i.designator),
    manufacturerPart: items.filter((i) => !i.manufacturerPart).map((i) => i.designator),
    supplierPart: items.filter((i) => !i.supplierPart).map((i) => i.designator),
  };

  return {
    schema: 1,
    sourceFiles: graph.sourceFiles,
    summary: {
      designatorCount: items.length,
      groupedCount: grouped.length,
      profileRegisteredCount: items.filter((i) => i.profileRegistered).length,
      unregisteredCount: items.filter((i) => !i.profileRegistered).length,
      pcbOnlyCount: items.filter((i) => i.presentIn.length === 1 && i.presentIn[0] === 'pcb').length,
      missingValueCount: missing.value.length,
      missingFootprintCount: missing.footprint.length,
      missingSupplierPartCount: missing.supplierPart.length,
    },
    items,
    grouped,
    missing,
    notes: [
      '型号/Value/封装/MPN 仅取工程记录里实际填写的字段，缺失项列在 missing，不补齐猜测值。',
      'profileRegistered=true 表示型号（含 aliases 归一后）已录入离线档案 profiles/devices.json；未登记的器件不在静态电气核对与替代关系范围内。',
      'referenceUrl 优先取离线档案 sources（多数为立创商城器件页或数据手册），未登记器件按 supplierPart 的 C 编号生成立创商城产品页链接；链接仅作检索入口，未联网校验。',
      '材料清单不判断替代料是否已有库存或生命周期状态，也不等同于采购 BOM 审核。',
    ],
  };
}

const POWER_NET_RE = /^(?:[+-]?\d+(?:\.\d+)?(?:v\d*)?|[adp]?v(?:cc|dd)(?:a|d|io|q)?\d*|[adp]?gnd|[ad]?vss|v(?:bus|bat|in|out|ref|ppa|core|ccio|ddio|ee)|t_vcc|vref[\w+]*)$/i;

/** 判断网络名是否像电源/地网：网名可解析为标称电压，或是常见电源网名/含 GND/VCC/VDD/VBUS/VBAT 片段。 */
export function isPowerRailName(name) {
  const t = String(name ?? '').trim();
  if (!t) return false;
  if (parseRailVoltage(t) !== null) return true;
  if (POWER_NET_RE.test(t)) return true;
  if (/(?:^|[_\-\s])(?:gnd|vss|vcc|vdd|vbus|vbat|vin|vout)(?:$|[_\-\s\d])/i.test(t)) return true;
  return false;
}

function buildPinMap(graph) {
  const pcbBy = new Map();
  for (const c of graph.components.values()) {
    if (c.domain === 'pcb') pcbBy.set(`${c.path}::${c.id}`, c);
  }
  const byNet = new Map();
  const padNet = new Map();
  const seen = new Set();
  for (const p of graph.padNets ?? []) {
    if (!p.net) continue;
    let parts;
    try { parts = JSON.parse(p.id); } catch { continue; }
    if (!Array.isArray(parts) || parts[0] !== 'PAD_NET') continue;
    const comp = pcbBy.get(`${p.path}::${parts[1]}`);
    if (!comp) continue;
    const pad = String(parts[2]);
    if (!byNet.has(p.net)) byNet.set(p.net, []);
    const key = `${comp.path}::${comp.designator}::${pad}::${p.net}`;
    if (!seen.has(key)) {
      seen.add(key);
      byNet.get(p.net).push({ net: p.net, path: comp.path, designator: comp.designator, pad });
    }
    padNet.set(`${comp.designator}::${pad}`, p.net);
  }
  return { byNet, padNet };
}

function isGroundNet(name) {
  return /gnd|vss/i.test(String(name ?? ''));
}

function signalOf(profile, pad) {
  if (!profile?.signals) return null;
  for (const [signal, p] of Object.entries(profile.signals)) {
    if (String(p) === String(pad)) return signal;
  }
  return null;
}

/**
 * 电源树草稿：由 PCB PAD_NET 还原每个电源/地网上的器件与焊盘，识别稳压器（VIN→VOUT）、主控的供电/复位/BOOT/晶振网络，
 * 并按档案标称值做网名电压与器件供电/输出范围对照。负载电流、上电时序、实测波形等工程里没有的数据不编造，列入 manualInputs。
 */
export function buildPowerTree(graph, profiles, materialList = buildMaterialList(graph, profiles)) {
  const matByDes = new Map(materialList.items.map((i) => [i.designator, i]));
  const { byNet, padNet } = buildPinMap(graph);

  const rails = [];
  for (const [net, rawPins] of byNet) {
    if (!isPowerRailName(net)) continue;
    const pins = [];
    const boards = [...new Set(rawPins.map(p => p.path))].map(path => ({ path, ...railCapacitors(graph, path, net) }));
    const unknownCaps = boards.flatMap(b => b.unknown);
    const capDesignators = boards.flatMap(b => b.caps.map(c => c.designator));
    const capTotalUf = boards.length === 1 ? boards[0].totalUf : null;
    for (const p of rawPins) {
      const mat = matByDes.get(p.designator);
      const { profile } = profileOf(profiles, mat?.name);
      const signal = signalOf(profile, p.pad);
      pins.push({
        designator: p.designator,
        pad: p.pad,
        name: mat?.name ?? null,
        profileRegistered: Boolean(mat?.profileRegistered),
        signal,
      });
    }
    // 同一器件多个焊盘接同一网络（如多地脚）时合并列出，但保留焊盘号。
    const devices = [];
    const seenDevice = new Set();
    for (const p of pins) {
      const k = `${p.designator}`;
      if (seenDevice.has(k)) continue;
      seenDevice.add(k);
      devices.push({
        designator: p.designator,
        name: p.name,
        pins: pins.filter((x) => x.designator === p.designator).map((x) => ({ pad: x.pad, signal: x.signal })),
      });
    }
    rails.push({
      net,
      parsedVoltage: parseRailVoltage(net),
      ground: isGroundNet(net),
      pinCount: pins.length,
      deviceCount: devices.length,
      devices,
      capacitors: {
        designators: sortDesignators(new Set(capDesignators)),
        count: capDesignators.length,
        totalUf: capTotalUf, boards,
        unknownValue: sortDesignators(new Set(unknownCaps)),
      },
    });
  }
  rails.sort((a, b) => collator.compare(a.net, b.net));

  const regulators = [];
  const controllers = [];
  for (const item of materialList.items) {
    const { profile } = profileOf(profiles, item.name);
    if (!profile?.signals) continue;
    const s = profile.signals;
    const netOf = (sig) => (s[sig] !== undefined ? padNet.get(`${item.designator}::${String(s[sig])}`) ?? null : undefined);
    const elec = profile.electrical ?? {};
    if (s.VIN !== undefined && s.VOUT !== undefined) {
      regulators.push({
        designator: item.designator,
        name: item.name,
        package: profile.package ?? item.package,
        inputNet: netOf('VIN'),
        outputNet: netOf('VOUT'),
        enableNet: s.EN !== undefined ? netOf('EN') : null,
        groundNet: s.GND !== undefined ? netOf('GND') : (s.VSS !== undefined ? netOf('VSS') : null),
        outputVoltageV: elec.outputVoltageV ?? null,
        outputCurrentA: elec.outputCurrentA ?? null,
        // LDO 档案用 inputMinV/inputMaxV 表示输入范围，MCU 用 supplyMinV/supplyMaxV 表示供电范围。
        supplyMinV: elec.supplyMinV ?? elec.inputMinV ?? null,
        supplyMaxV: elec.supplyMaxV ?? elec.inputMaxV ?? null,
      });
    }
    if (profile.family === 'MCU' || s.VDD !== undefined) {
      const pin = (sig) => (s[sig] !== undefined ? padNet.get(`${item.designator}::${String(s[sig])}`) ?? null : null);
      controllers.push({
        designator: item.designator,
        name: item.name,
        package: profile.package ?? item.package,
        vddNet: pin('VDD') ?? pin('VCC'),
        vssNet: pin('VSS') ?? pin('GND'),
        nrstNet: pin('NRST'),
        boot0Net: pin('BOOT0'),
        oscInNet: pin('OSC_IN'),
        oscOutNet: pin('OSC_OUT'),
        maxFreqMHz: profile.electrical?.maxFreqMHz ?? null,
        flashKB: profile.electrical?.flashKB ?? null,
        ramKB: profile.electrical?.ramKB ?? null,
        tempMinC: profile.electrical?.tempMinC ?? null,
        tempMaxC: profile.electrical?.tempMaxC ?? null,
      });
    }
  }
  regulators.sort((a, b) => collator.compare(a.designator, b.designator));
  controllers.sort((a, b) => collator.compare(a.designator, b.designator));

  const warnings = [];
  const notes = [];
  for (const rail of rails) {
    if (rail.parsedVoltage === null && !isGroundNet(rail.net)) {
      notes.push(`网络 ${rail.net} 的标称电压无法从网名解析，可补测或按数据手册确认该轨电压。`);
    }
    for (const d of rail.devices) {
      const { profile } = profileOf(profiles, d.name);
      if (!profile) continue;
      const elec = profile.electrical ?? {};
      const padSignals = d.pins.map((p) => p.signal).filter(Boolean);
      if (rail.parsedVoltage !== null) {
        const supplySignals = padSignals.filter((x) => ['VDD', 'VIN', 'VCC'].includes(x));
        const minV = elec.supplyMinV ?? elec.inputMinV;
        const maxV = elec.supplyMaxV ?? elec.inputMaxV;
        if (supplySignals.length && minV !== undefined && maxV !== undefined) {
          if (withinSupply(rail.parsedVoltage, minV, maxV) === false) {
            warnings.push(`${d.designator}（${d.name}）${supplySignals[0]} 接在 ${rail.net}（标称 ${rail.parsedVoltage}V），超出档案供电范围 ${minV}–${maxV}V。`);
          }
        }
        if (padSignals.includes('VOUT') && elec.outputVoltageV !== undefined) {
          if (Math.abs(rail.parsedVoltage - elec.outputVoltageV) > 1e-9) {
            warnings.push(`${d.designator}（${d.name}）VOUT 接在 ${rail.net}（标称 ${rail.parsedVoltage}V），与档案输出电压 ${elec.outputVoltageV}V 不一致。`);
          }
        }
      }
    }
  }
  for (const r of regulators) {
    if (!r.inputNet) notes.push(`稳压器 ${r.designator}（${r.name}）未在 PCB PAD_NET 中找到 VIN 网络。`);
    if (!r.outputNet) notes.push(`稳压器 ${r.designator}（${r.name}）未在 PCB PAD_NET 中找到 VOUT 网络。`);
    if (r.inputNet && r.outputNet && r.inputNet === r.outputNet) {
      warnings.push(`稳压器 ${r.designator}（${r.name}）的 VIN 与 VOUT 接在同一网络 ${r.inputNet}。`);
    }
  }
  for (const c of controllers) {
    if (!c.vddNet) notes.push(`主控 ${c.designator}（${c.name}）未在 PCB PAD_NET 中找到 VDD 网络。`);
  }

  const railNames = new Set(rails.map((r) => r.net));
  const produced = new Set(regulators.map((r) => r.outputNet).filter(Boolean));
  const roots = rails
    .filter((r) => !produced.has(r.net) && !isGroundNet(r.net))
    .map((r) => r.net)
    .filter((n) => railNames.has(n));

  const manualInputs = [
    { item: '负载电流', neededFor: '确认 LDO/电源余量与降额', how: '按各 IC 数据手册典型/最大工作电流估算，或实测各轨电流' },
    { item: '上电时序与复位/BOOT 状态', neededFor: '确认 EN 驱动、复位延时、启动方式', how: '由原理图 EN/BOOT 引脚接法与主控手册确认；时序需示波器实测' },
    { item: '固件与时钟树配置', neededFor: '确认主频、外设、Flash/SRAM 余量', how: '看固件工程（如 SystemClock_Config、sdkconfig）与主控手册' },
    { item: '纹波/瞬态/温升实测', neededFor: '系统级电气签核', how: '样板示波器/万用表与温升测试；无样板时用 SPICE 仿真并标注仿真条件' },
    { item: '关键无源件容差与降额', neededFor: '输出电容、电感、耐压复核', how: '按电容/电感数据手册核对容值、ESR、耐压与温度特性' },
  ];

  return {
    schema: 1,
    sourceFiles: graph.sourceFiles,
    summary: {
      railCount: rails.length,
      regulatorCount: regulators.length,
      controllerCount: controllers.length,
      rootRails: roots,
      unknownVoltageRailCount: rails.filter((r) => r.parsedVoltage === null && !r.ground).length,
      warningCount: warnings.length,
    },
    rails,
    regulators,
    controllers,
    rootRails: roots,
    warnings,
    notes,
    manualInputs,
  };
}

export function renderMaterialListMarkdown(materialList) {
  const L = [];
  const s = materialList.summary;
  L.push('# 材料清单（BOM 与手册索引）');
  L.push('');
  L.push(`源文件：${materialList.sourceFiles.join('、')}`);
  L.push('');
  L.push(`位号总数 ${s.designatorCount}，合并后物料条目 ${s.groupedCount} 个；已录入离线档案 ${s.profileRegisteredCount} 个，未登记 ${s.unregisteredCount} 个；仅 PCB 存在 ${s.pcbOnlyCount} 个。`);
  L.push('');
  L.push('## 按位号明细');
  L.push('');
  L.push('| 位号 | 型号/名称 | Value | 封装 | MPN | 立创编号 | 档案 | 可替代 | 手册/来源链接 |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const it of materialList.items) {
    const profile = it.profileRegistered ? `已登记（${it.profileKey}）` : '未登记';
    const alts = it.alternatives.length ? it.alternatives.join('、') : '—';
    const link = it.referenceUrl ? `<${String(it.referenceUrl).replace(/[<>\s|]/g, encodeURIComponent)}>` : '—';
    L.push(`| ${mdCell(it.designator)} | ${mdCell(it.name)} | ${mdCell(it.value)} | ${mdCell(it.footprint)} | ${mdCell(it.manufacturerPart)} | ${mdCell(it.supplierPart)} | ${mdCell(profile)} | ${mdCell(alts)} | ${link} |`);
  }
  L.push('');
  L.push('## 合并物料');
  L.push('');
  L.push('| 型号/名称 | Value | 封装 | MPN | 数量 | 位号 |');
  L.push('| --- | --- | --- | --- | ---: | --- |');
  for (const g of materialList.grouped) {
    L.push(`| ${mdCell(g.name)} | ${mdCell(g.value)} | ${mdCell(g.footprint)} | ${mdCell(g.manufacturerPart)} | ${g.quantity} | ${mdCell(g.designators.join('、'))} |`);
  }
  L.push('');
  const missingLines = [];
  if (materialList.missing.value.length) missingLines.push(`- 缺 Value：${materialList.missing.value.join('、')}`);
  if (materialList.missing.footprint.length) missingLines.push(`- 缺封装：${materialList.missing.footprint.join('、')}`);
  if (materialList.missing.manufacturerPart.length) missingLines.push(`- 缺 MPN：${materialList.missing.manufacturerPart.join('、')}`);
  if (materialList.missing.supplierPart.length) missingLines.push(`- 缺立创编号：${materialList.missing.supplierPart.join('、')}`);
  if (missingLines.length) {
    L.push('## 缺失字段');
    L.push('');
    L.push(...missingLines);
    L.push('');
  }
  L.push('## 说明');
  L.push('');
  for (const n of materialList.notes) L.push(`- ${n}`);
  L.push('');
  return `${L.join('\n')}\n`;
}

export function renderPowerTreeMarkdown(powerTree) {
  const L = [];
  const s = powerTree.summary;
  L.push('# 电源树与关键网络（工程记录推导草稿）');
  L.push('');
  L.push(`源文件：${powerTree.sourceFiles.join('、')}`);
  L.push('');
  L.push(`识别到电源/地网 ${s.railCount} 个（其中网名无法解析标称电压 ${s.unknownVoltageRailCount} 个）、稳压器 ${s.regulatorCount} 个、主控 ${s.controllerCount} 个；顶层未受稳的轨：${s.rootRails.length ? s.rootRails.join('、') : '—'}。`);
  L.push('');
  L.push('## 电源轨');
  L.push('');
  L.push('| 网络 | 网名标称电压 | 器件数 | 焊盘数 | 器件（焊盘/信号） | 电容 |');
  L.push('| --- | --- | ---: | ---: | --- | --- |');
  for (const r of powerTree.rails) {
    const devs = r.devices.map((d) => {
      const pins = d.pins.map((p) => `${p.pad}${p.signal ? `/${p.signal}` : ''}`).join(',');
      return `${d.designator}（${pins}）`;
    }).join('；');
    const caps = r.capacitors.count
      ? `${r.capacitors.designators.join('、')}，${r.capacitors.totalUf === null ? '合计未确定，详见分板明细' : `对地标称合计 ${r.capacitors.totalUf} µF`}${r.capacitors.unknownValue.length ? `；无 Value 无法计入：${r.capacitors.unknownValue.join('、')}` : ''}`
      : '—';
    const voltage = r.ground ? '地（0 V）' : (r.parsedVoltage === null ? '未知（网名未含电压）' : `${r.parsedVoltage} V`);
    L.push(`| ${mdCell(r.net)} | ${mdCell(voltage)} | ${r.deviceCount} | ${r.pinCount} | ${mdCell(devs)} | ${mdCell(caps)} |`);
  }
  L.push('');
  L.push('## 稳压器（VIN → VOUT）');
  L.push('');
  if (powerTree.regulators.length) {
    L.push('| 位号 | 型号 | 输入网 | 输出网 | EN 网 | 输出能力 | 供电范围 |');
    L.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of powerTree.regulators) {
      const cap = [r.outputVoltageV !== null ? `${r.outputVoltageV} V` : null, r.outputCurrentA !== null ? `${r.outputCurrentA} A` : null].filter(Boolean).join(' / ') || '—';
      const supply = (r.supplyMinV !== null || r.supplyMaxV !== null) ? `${r.supplyMinV ?? '?'}–${r.supplyMaxV ?? '?'} V` : '—';
      L.push(`| ${mdCell(r.designator)} | ${mdCell(r.name)} | ${mdCell(r.inputNet ?? '未找到')} | ${mdCell(r.outputNet ?? '未找到')} | ${mdCell(r.enableNet)} | ${mdCell(cap)} | ${mdCell(supply)} |`);
    }
  } else {
    L.push('（未在已登记档案中识别到带 VIN/VOUT 的稳压器）');
  }
  L.push('');
  L.push('## 主控 / 供电与复位、启动、晶振相关网络');
  L.push('');
  if (powerTree.controllers.length) {
    L.push('| 位号 | 型号 | VDD | VSS | NRST | BOOT0 | OSC_IN | OSC_OUT | 主频/存储 |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const c of powerTree.controllers) {
      const mem = [
        c.maxFreqMHz !== null ? `${c.maxFreqMHz} MHz` : null,
        c.flashKB !== null ? `Flash ${c.flashKB} KB` : null,
        c.ramKB !== null ? `RAM ${c.ramKB} KB` : null,
      ].filter(Boolean).join(' / ') || '—';
      L.push(`| ${mdCell(c.designator)} | ${mdCell(c.name)} | ${mdCell(c.vddNet ?? '未找到')} | ${mdCell(c.vssNet)} | ${mdCell(c.nrstNet)} | ${mdCell(c.boot0Net)} | ${mdCell(c.oscInNet)} | ${mdCell(c.oscOutNet)} | ${mdCell(mem)} |`);
    }
  } else {
    L.push('（未在已登记档案中识别到主控）');
  }
  L.push('');
  if (powerTree.warnings.length) {
    L.push('## 标称值对照警告');
    L.push('');
    for (const w of powerTree.warnings) L.push(`- ${w}`);
    L.push('');
  }
  if (powerTree.notes.length) {
    L.push('## 提示');
    L.push('');
    for (const n of powerTree.notes) L.push(`- ${n}`);
    L.push('');
  }
  L.push('## 工程记录中无法推导、需人工提供或实测的信息');
  L.push('');
  for (const m of powerTree.manualInputs) L.push(`- **${m.item}**（用于：${m.neededFor}）——${m.how}`);
  L.push('');
  L.push('本导出只整理工程记录与离线档案中的静态信息，不替代 SPICE 仿真、样板实测或数据手册签核；负载电流、时序、纹波/瞬态/温升均未在工程文件中给出。');
  L.push('');
  return `${L.join('\n')}\n`;
}
