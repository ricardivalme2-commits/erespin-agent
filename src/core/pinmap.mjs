import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { displayDevice } from './graph.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export function loadProfiles(path = join(here, '../../profiles/devices.json')) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 实际 MPN 可能带订货后缀（如 ME6211C33M5G-N），通过 aliases 归一到档案主键。 */
export function canonicalDeviceName(profiles, name) {
  if (Object.hasOwn(profiles.devices, name)) return name;
  for (const [key, device] of Object.entries(profiles.devices)) {
    if (Array.isArray(device.aliases) && device.aliases.includes(name)) return key;
  }
  return null;
}

export function deviceProfile(profiles, name) {
  const key = canonicalDeviceName(profiles, name);
  return key ? profiles.devices[key] : null;
}

/** TSOT-23-5 与 SOT-23-5 共焊盘：profile 用 altPackages 显式声明此类兼容，不做泛指推断。 */
export function packagesCompatible(source, target) {
  if (!source?.package || !target?.package) return false;
  if (source.package === target.package) return true;
  if ((source.altPackages ?? []).includes(target.package)) return true;
  if ((target.altPackages ?? []).includes(source.package)) return true;
  return false;
}

/** 按信号名把源器件的焊盘号映射到目标器件。 */
export function mapSignals(fromDevice, toDevice, profiles) {
  const from = deviceProfile(profiles, fromDevice);
  const to = deviceProfile(profiles, toDevice);
  const mapping = [];
  const unmapped = [];
  for (const [signal, fromPad] of Object.entries(from?.signals ?? {})) {
    if (to?.signals?.[signal] === undefined) {
      unmapped.push({ signal, fromPad, reason: '目标器件缺少该信号' });
    } else {
      mapping.push({ signal, fromPad, toPad: to.signals[signal], changed: String(fromPad) !== String(to.signals[signal]) });
    }
  }
  return { mapping, unmapped, remapCount: mapping.filter((m) => m.changed).length };
}

/** 从网络名解析标称电压：3V3 → 3.3，5V → 5，1V8 → 1.8，3.3V → 3.3；无法解析返回 null。 */
export function parseRailVoltage(netName) {
  if (typeof netName !== 'string') return null;
  const t = netName.trim();
  if (/^(?:[ADP]?GND|[AD]?VSS)$/i.test(t)) return 0;
  const embedded = t.match(/^([+-]?\d+)V(\d+)$/i);
  const decimal = t.match(/^([+-]?\d+(?:\.\d+)?)V$/i);
  const value = embedded ? Number(embedded[1] + '.' + embedded[2]) : decimal ? Number(decimal[1]) : null;
  return Number.isFinite(value) ? value : null;
}

export function withinSupply(rail, min, max) {
  if (![rail, min, max].every(Number.isFinite)) return null;
  return rail >= min - 1e-9 && rail <= max + 1e-9;
}

/** 取器件某信号焊盘在 PCB 上连接的网络名。 */
function padNetFromGraph(graph, designator, pad) {
  const pcb = [...graph.components.values()].filter((c) => c.domain === 'pcb' && c.designator === designator);
  for (const p of graph.padNets ?? []) {
    let parts;
    try { parts = JSON.parse(p.id); } catch { continue; }
    if (!Array.isArray(parts) || parts[0] !== 'PAD_NET') continue;
    if (String(parts[2]) !== String(pad)) continue;
    if (pcb.some((c) => String(c.id) === String(parts[1]) && c.path === p.path)) return p.net ?? null;
  }
  return null;
}

const fmtV = (n) => `${Number(n)}V`;
const fmtUA = (a) => `${Number((Number(a) * 1e6).toFixed(2))}µA`;

/** 解析容值文本为 µF：支持 100nF / 0.1uF / 4.7µ / 1uF / 104（EIA 三位标法，单位 pF）；无法识别返回 null。 */
export function parseCapacitanceUf(text) {
  if (typeof text !== 'string') return null;
  const raw = text.trim().replace(/\s+/g, '');
  if (!raw) return null;
  const head = raw.split(/[/,]/)[0];
  const m = head.match(/^(\d+(?:\.\d+)?)([pnuµmμ]?)(?:f|F)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2];
  if (!unit && /f$/i.test(head)) return n * 1e6;
  if (!unit) {
    if (/^\d{3}$/.test(m[1])) return (Number(m[1].slice(0, 2)) * 10 ** Number(m[1][2])) / 1e6;
    return n;
  }
  if (unit === 'm') return n * 1000;
  if (unit === 'p') return n / 1e6;
  if (unit === 'n') return n / 1e3;
  return n;
}

// 限定同一块板、同一对网络。没有可解析值的电容单独列出，绝不按 0 µF 判不足。
export function railCapacitors(graph, path, net, ground = null) {
  const connections = new Map();
  for (const p of graph.padNets ?? []) {
    if (p.path !== path || !p.net) continue;
    let id;
    try { id = JSON.parse(p.id); } catch { continue; }
    if (!Array.isArray(id) || id[0] !== 'PAD_NET') continue;
    const key = String(id[1]);
    if (!connections.has(key)) connections.set(key, new Set());
    connections.get(key).add(p.net);
  }
  const caps = [];
  for (const c of graph.components.values()) {
    if (c.domain !== 'pcb' || c.path !== path || !/^C\d/i.test(c.designator)) continue;
    const nets = connections.get(String(c.id));
    if (!nets?.has(net) || nets.size !== 2) continue;
    const other = [...nets].find((n) => n !== net);
    if (ground ? other !== ground : !/^(?:[ADP]?GND|[AD]?VSS)$/i.test(other)) continue;
    const value = String(c.value ?? '').trim() || c.libraryValue || null;
    caps.push({ designator: c.designator, value, uF: parseCapacitanceUf(value),
      source: String(c.value ?? '').trim() ? 'instance' : c.libraryValue ? 'device' : 'unknown' });
  }
  const knownUf = Number(caps.reduce((sum, c) => sum + (c.uF ?? 0), 0).toFixed(9));
  const unknown = caps.filter((c) => c.uF === null).map((c) => c.designator);
  return { net, knownUf, totalUf: unknown.length ? null : knownUf, unknown, caps };
}

export function capacitanceOnNet(graph, designator, pad, groundPad) {
  const owner = [...graph.components.values()].find(c => c.domain === 'pcb' && c.designator === designator);
  const net = padNetFromGraph(graph, designator, pad);
  const ground = groundPad == null ? null : padNetFromGraph(graph, designator, groundPad);
  if (!net || !owner) return { net: null, totalUf: null, knownUf: 0, unknown: [], caps: [] };
  return railCapacitors(graph, owner.path, net, ground);
}

/**
 * 电气约束：依据档案中的标称电气字段核验供电/输出电压，不替代数据手册复核。
 * 返回逐项结果；无法核验的项记为 passed=null 并给出原因，不伪造通过。
 */
export function checkElectrical(rep, graph, profiles, railOverrides = new Map()) {
  const source = deviceProfile(profiles, rep.from);
  const target = deviceProfile(profiles, rep.to);
  const items = [];
  const reasons = [];
  const warnings = [];
  const item = (kind, passed, detail, extra = {}) => items.push({ designator: rep.designator, kind, passed, detail, ...extra });

  if (source && target && source.family && target.family && source.family !== target.family) {
    const reason = `${rep.designator}: ${rep.from}(${source.family}) 与 ${rep.to}(${target.family}) 器件类别不同`;
    reasons.push(reason);
    item('family', false, reason);
  }

  const t = target?.electrical ?? null;
  const s = source?.electrical ?? null;

  // 供电电压：用原理图/PCB 上 VDD 焊盘连接的网络名推断板载电压（可被同一计划里的 LDO 输出电压覆盖）。
  if (t && t.supplyMinV !== undefined && t.supplyMaxV !== undefined) {
    const vddPad = source?.signals?.VDD ?? target.signals?.VDD;
    const net = padNetFromGraph(graph, rep.designator, vddPad);
    const rail = net ? (railOverrides.get(net.trim().toLowerCase()) ?? parseRailVoltage(net)) : null;
    if (rail === null) {
      const detail = `未能从 ${rep.designator} 的 VDD 网络${net ? `（${net}）` : ''} 解析供电电压，未校验 ${rep.to} 的供电范围`;
      warnings.push(detail);
      item('supply-rail', null, detail, { net, railV: null, range: [t.supplyMinV, t.supplyMaxV] });
    } else {
      const ok = withinSupply(rail, t.supplyMinV, t.supplyMaxV);
      const detail = ok
        ? `板载网络 ${net} 为 ${fmtV(rail)}，在 ${rep.to} 标称供电范围 ${fmtV(t.supplyMinV)}–${fmtV(t.supplyMaxV)} 内`
        : `${rep.designator}: 目标 ${rep.to} 供电范围 ${fmtV(t.supplyMinV)}–${fmtV(t.supplyMaxV)} 不包含板载网络 ${net}（${fmtV(rail)}）`;
      item('supply-rail', ok, detail, { net, railV: rail, range: [t.supplyMinV, t.supplyMaxV] });
      if (!ok) reasons.push(detail);
    }
  } else if (target && target.family === 'MCU') {
    const detail = `${rep.to} 档案未提供供电范围，未校验供电电压`;
    warnings.push(detail);
    item('supply-rail', null, detail);
  }

  // 输出电压：不得改变所在电源轨的标称电压。
  if (t && t.outputVoltageV !== undefined) {
    const voutPad = source?.signals?.VOUT ?? target.signals?.VOUT;
    const net = padNetFromGraph(graph, rep.designator, voutPad);
    const rail = net ? parseRailVoltage(net) : null;
    if (s && s.outputVoltageV !== undefined && Number(s.outputVoltageV) !== Number(t.outputVoltageV)) {
      const detail = `${rep.designator}: 输出电压由 ${fmtV(s.outputVoltageV)} 变为 ${fmtV(t.outputVoltageV)}，会改变整板供电`;
      item('output-voltage', false, detail, { fromV: s.outputVoltageV, toV: t.outputVoltageV, net });
      reasons.push(detail);
    } else if (rail === null) {
      const detail = `${rep.designator}: 未能解析 VOUT 网络 ${net ?? '未知'}，未校验板载电压与 ${fmtV(t.outputVoltageV)} 是否一致`;
      item('output-voltage', null, detail, { net, railV: null, toV: t.outputVoltageV });
      warnings.push(detail);
    } else if (Math.abs(rail - t.outputVoltageV) > 1e-9) {
      const detail = `${rep.designator}: 目标 ${rep.to} 输出 ${fmtV(t.outputVoltageV)}，与板载网络 ${net}（${fmtV(rail)}）不一致`;
      item('output-voltage', false, detail, { toV: t.outputVoltageV, net, railV: rail });
      reasons.push(detail);
    } else {
      item('output-voltage', true, `输出电压 ${fmtV(t.outputVoltageV)} 与板载网络 ${net ?? '未知'} 一致`, { toV: t.outputVoltageV, net, railV: rail });
    }
  }

  // 输入电压范围：收窄时提示人工确认上级供电。
  if (s && t && s.inputMinV !== undefined && t.inputMinV !== undefined
    && (t.inputMinV > s.inputMinV || t.inputMaxV < s.inputMaxV)) {
    const detail = `${rep.designator}: 输入电压范围 ${fmtV(s.inputMinV)}–${fmtV(s.inputMaxV)} → ${fmtV(t.inputMinV)}–${fmtV(t.inputMaxV)}，需确认上级供电落在新范围内`;
    warnings.push(detail);
    item('input-range', true, detail, { fromRange: [s.inputMinV, s.inputMaxV], toRange: [t.inputMinV, t.inputMaxV], narrowed: true });
  } else if (s && t && s.inputMinV !== undefined && t.inputMinV !== undefined) {
    item('input-range', true, `输入电压范围 ${fmtV(t.inputMinV)}–${fmtV(t.inputMaxV)} 覆盖原范围`, { narrowed: false });
  }

  // 输出电流能力：下降时提示确认负载。
  if (s && t && s.outputCurrentA !== undefined && t.outputCurrentA !== undefined) {
    if (Number(t.outputCurrentA) < Number(s.outputCurrentA)) {
      const detail = `${rep.designator}: 最大输出电流由 ${s.outputCurrentA}A 降至 ${t.outputCurrentA}A，需确认负载电流不超过 ${t.outputCurrentA}A`;
      warnings.push(detail);
      item('output-current', true, detail, { fromA: s.outputCurrentA, toA: t.outputCurrentA, derated: true });
    } else {
      item('output-current', true, `最大输出电流 ${s.outputCurrentA}A → ${t.outputCurrentA}A`, { fromA: s.outputCurrentA, toA: t.outputCurrentA, derated: false });
    }
  }

  // 供电范围：收窄时提示人工确认上下限余量（板载实际电压由 supply-rail 检查负责）。
  if (s && t && s.supplyMinV !== undefined && t.supplyMinV !== undefined) {
    if (t.supplyMinV > s.supplyMinV || t.supplyMaxV < s.supplyMaxV) {
      const detail = `${rep.designator}: 供电范围由 ${fmtV(s.supplyMinV)}–${fmtV(s.supplyMaxV)} 收窄为 ${fmtV(t.supplyMinV)}–${fmtV(t.supplyMaxV)}，需确认板载供电与上下限余量`;
      warnings.push(detail);
      item('supply-range', true, detail, { fromRange: [s.supplyMinV, s.supplyMaxV], toRange: [t.supplyMinV, t.supplyMaxV], narrowed: true });
    } else {
      item('supply-range', true, `供电范围 ${fmtV(t.supplyMinV)}–${fmtV(t.supplyMaxV)} 覆盖原范围`, { narrowed: false });
    }
  }

  // 工作温度范围：收窄时提示确认实际环境温度。
  if (s && t && s.tempMinC !== undefined && t.tempMinC !== undefined) {
    if (t.tempMinC > s.tempMinC || t.tempMaxC < s.tempMaxC) {
      const detail = `${rep.designator}: 工作温度范围由 ${s.tempMinC}–${s.tempMaxC}°C 收窄为 ${t.tempMinC}–${t.tempMaxC}°C，需确认实际环境温度`;
      warnings.push(detail);
      item('temperature-range', true, detail, { fromRange: [s.tempMinC, s.tempMaxC], toRange: [t.tempMinC, t.tempMaxC], narrowed: true });
    } else {
      item('temperature-range', true, `工作温度范围 ${t.tempMinC}–${t.tempMaxC}°C 覆盖原范围`, { narrowed: false });
    }
  } else if (s && t) {
    item('temperature-range', null, `${rep.from} 或 ${rep.to} 档案未提供工作温度范围，未校验`);
  }

  // MCU 专属：内核架构、主频、片上存储；只能做静态提示，固件兼容性必须重新编译验证。
  if (source?.family === 'MCU' && target?.family === 'MCU') {
    if (s?.core && t?.core) {
      if (String(s.core) !== String(t.core)) {
        const detail = `${rep.designator}: 内核架构由 ${s.core} 变为 ${t.core}，固件需按目标内核/外设重新移植并编译验证`;
        warnings.push(detail);
        item('cpu-core', true, detail, { fromCore: s.core, toCore: t.core, changed: true });
      } else {
        item('cpu-core', true, `内核架构一致（${t.core}）`, { changed: false });
      }
    } else {
      item('cpu-core', null, `${rep.from} 或 ${rep.to} 档案未提供内核架构，未校验`);
    }

    if (s?.maxFreqMHz !== undefined && t?.maxFreqMHz !== undefined) {
      if (Number(t.maxFreqMHz) < Number(s.maxFreqMHz)) {
        const detail = `${rep.designator}: 最大主频由 ${s.maxFreqMHz}MHz 降至 ${t.maxFreqMHz}MHz，需确认时序与波特率余量`;
        warnings.push(detail);
        item('max-frequency', true, detail, { fromMHz: s.maxFreqMHz, toMHz: t.maxFreqMHz, reduced: true });
      } else {
        item('max-frequency', true, `最大主频 ${s.maxFreqMHz}MHz → ${t.maxFreqMHz}MHz`, { reduced: false });
      }
    } else {
      item('max-frequency', null, `${rep.from} 或 ${rep.to} 档案未提供最大主频，未校验`);
    }

    const flashPair = s?.flashKB !== undefined && t?.flashKB !== undefined;
    const ramPair = s?.ramKB !== undefined && t?.ramKB !== undefined;
    if (flashPair || ramPair) {
      const pieces = [];
      const missing = [];
      let reduced = false;
      if (flashPair) {
        pieces.push(`Flash ${s.flashKB}KB → ${t.flashKB}KB`);
        if (Number(t.flashKB) < Number(s.flashKB)) reduced = true;
      } else missing.push('Flash');
      if (ramPair) {
        pieces.push(`RAM ${s.ramKB}KB → ${t.ramKB}KB`);
        if (Number(t.ramKB) < Number(s.ramKB)) reduced = true;
      } else missing.push('RAM');
      const detail = `${rep.designator}: 片上存储 ${pieces.join('、')}${reduced ? '，容量下降需确认固件占用' : ''}${missing.length ? `（${missing.join('/')} 档案未提供，未校验）` : ''}`;
      if (reduced) warnings.push(detail);
      item('memory', missing.length ? null : true, detail, {
        reduced, flashChecked: flashPair, ramChecked: ramPair,
        fromFlashKB: s?.flashKB, toFlashKB: t?.flashKB, fromRamKB: s?.ramKB, toRamKB: t?.ramKB,
      });
    } else {
      item('memory', null, `${rep.from} 或 ${rep.to} 档案未提供 Flash/RAM 容量，未校验`);
    }
  }

  // LDO 专属：压差、静态电流、PSRR、输出噪声、EN/放电行为、输出电容要求。
  const ldoCtx = source?.family === 'LDO' || target?.family === 'LDO';
  if (ldoCtx) {
    const vinPad = source?.signals?.VIN ?? target?.signals?.VIN;
    const net = vinPad !== undefined ? padNetFromGraph(graph, rep.designator, vinPad) : null;
    const vin = net ? (railOverrides.get(net.trim().toLowerCase()) ?? parseRailVoltage(net)) : null;
    const inRange = withinSupply(vin, t?.inputMinV, t?.inputMaxV);
    const vinDetail = inRange === null
      ? `${rep.designator}: VIN 网络 ${net ?? '未知'} 电压或输入范围缺失，未校验输入电压`
      : `${rep.designator}: VIN ${net}（${fmtV(vin)}）${inRange ? '在' : '超出'} ${rep.to} 输入范围 ${t.inputMinV}–${t.inputMaxV}V`;
    item('input-rail', inRange, vinDetail, { net, vinV: vin, range: [t?.inputMinV, t?.inputMaxV] });
    if (inRange === false) reasons.push(vinDetail);
    if (inRange === null) warnings.push(vinDetail);

    if (s?.dropoutV !== undefined && t?.dropoutV !== undefined) {
      if (Number(t.dropoutV) > Number(s.dropoutV)) {
        const detail = `${rep.designator}: 标称压差由 ${fmtV(s.dropoutV)} 增至 ${fmtV(t.dropoutV)}，低压输入时需重新核算输入余量`;
        warnings.push(detail);
        item('dropout-compare', true, detail, { fromV: s.dropoutV, toV: t.dropoutV, increased: true });
      } else {
        item('dropout-compare', true, `标称压差 ${fmtV(s.dropoutV)} → ${fmtV(t.dropoutV)}`, { increased: false });
      }
    } else {
      item('dropout-compare', null, `${rep.from} 或 ${rep.to} 档案未提供标称压差，未比较`);
    }

    if (t?.outputVoltageV !== undefined && t?.dropoutV !== undefined) {
      const requiredVinV = Number((Number(t.outputVoltageV) + Number(t.dropoutV)).toFixed(3));
      if (vin === null) {
        item('dropout-headroom', null, `未能从 ${rep.designator} 的 VIN 网络${net ? `（${net}）` : ''} 解析输入电压，未校验压差余量（需输入 ≥ ${fmtV(requiredVinV)}）`, { net, requiredVinV });
      } else {
        const marginV = Number((vin - t.outputVoltageV - t.dropoutV).toFixed(3));
        const ok = marginV >= -1e-9;
        const detail = ok
          ? `输入网络 ${net} 为 ${fmtV(vin)}，扣除输出 ${fmtV(t.outputVoltageV)} 与压差 ${fmtV(t.dropoutV)} 后余量 ${fmtV(marginV)}`
          : `${rep.designator}: 输入网络 ${net} 为 ${fmtV(vin)}，低于 ${rep.to} 维持 ${fmtV(t.outputVoltageV)} 输出所需的最小输入 ${fmtV(requiredVinV)}（压差 ${fmtV(t.dropoutV)}）`;
        item('dropout-headroom', ok, detail, { net, vinV: vin, marginV });
        if (!ok) reasons.push(detail);
        else if (marginV < 0.15) warnings.push(`${rep.designator}: 压差余量仅 ${fmtV(marginV)}，需确认输入跌落与负载瞬态`);
      }
    } else if (t?.outputVoltageV !== undefined) {
      item('dropout-headroom', null, `${rep.to} 档案未提供标称压差，未校验压差余量`);
    }

    if (s?.iqA !== undefined && t?.iqA !== undefined) {
      if (Number(t.iqA) > Number(s.iqA)) {
        const detail = `${rep.designator}: 静态电流由 ${fmtUA(s.iqA)} 增至 ${fmtUA(t.iqA)}，需确认电池/待机功耗预算`;
        warnings.push(detail);
        item('quiescent-current', true, detail, { fromA: s.iqA, toA: t.iqA, increased: true });
      } else {
        item('quiescent-current', true, `静态电流 ${fmtUA(s.iqA)} → ${fmtUA(t.iqA)}`, { fromA: s.iqA, toA: t.iqA, increased: false });
      }
    } else {
      item('quiescent-current', null, `${rep.from} 或 ${rep.to} 档案未提供静态电流，未比较`);
    }

    if (s?.psrrDb !== undefined && t?.psrrDb !== undefined) {
      if (Number(t.psrrDb) < Number(s.psrrDb)) {
        const detail = `${rep.designator}: PSRR 由 ${s.psrrDb}dB 降至 ${t.psrrDb}dB（档案录入值，测试条件可能不同），需评估电源纹波抑制`;
        warnings.push(detail);
        item('psrr', true, detail, { fromDb: s.psrrDb, toDb: t.psrrDb, reduced: true });
      } else {
        item('psrr', true, `PSRR ${s.psrrDb}dB → ${t.psrrDb}dB`, { fromDb: s.psrrDb, toDb: t.psrrDb, reduced: false });
      }
    } else {
      item('psrr', null, `${rep.from} 或 ${rep.to} 档案未提供 PSRR，未比较`);
    }

    if (s?.outputNoiseUvRms !== undefined && t?.outputNoiseUvRms !== undefined) {
      if (Number(t.outputNoiseUvRms) > Number(s.outputNoiseUvRms)) {
        const detail = `${rep.designator}: 输出噪声由 ${s.outputNoiseUvRms}µVrms 增至 ${t.outputNoiseUvRms}µVrms，需评估模拟/射频供电噪声`;
        warnings.push(detail);
        item('output-noise', true, detail, { fromUvRms: s.outputNoiseUvRms, toUvRms: t.outputNoiseUvRms, increased: true });
      } else {
        item('output-noise', true, `输出噪声 ${s.outputNoiseUvRms}µVrms → ${t.outputNoiseUvRms}µVrms`, { fromUvRms: s.outputNoiseUvRms, toUvRms: t.outputNoiseUvRms, increased: false });
      }
    } else {
      item('output-noise', null, `${rep.from} 或 ${rep.to} 档案未提供输出噪声，未比较`);
    }

    if (s?.enablePullDown === undefined && s?.outputDischarge === undefined
      && t?.enablePullDown === undefined && t?.outputDischarge === undefined) {
      item('enable-behavior', null, '两端档案均未标注 EN 内部下拉/输出放电，未校验');
    } else {
      const pick = (e) => [
        e?.enablePullDown === true ? 'EN 内部下拉' : null,
        e?.outputDischarge === true ? '输出放电' : null,
      ].filter(Boolean);
      const sourceStatus = pick(s);
      const targetStatus = pick(t);
      const gained = targetStatus.filter((x) => !sourceStatus.includes(x));
      const lost = sourceStatus.filter((x) => !targetStatus.includes(x));
      if (gained.length || lost.length) {
        const parts = [];
        if (gained.length) parts.push(`目标标注 ${gained.join('、')}（源器件档案未标注或没有），需确认 EN 驱动与关断时序`);
        if (lost.length) parts.push(`目标缺少/未标注 ${lost.join('、')}（源器件档案标注有），关断行为可能不同`);
        const detail = `${rep.designator}: ${parts.join('；')}`;
        warnings.push(detail);
        item('enable-behavior', true, detail, { gained, lost });
      } else {
        item('enable-behavior', true, `EN 下拉/输出放电标注一致${sourceStatus.length ? `（${sourceStatus.join('、')}）` : '（均未标注）'}`, { gained: [], lost: [] });
      }
    }

    if (t?.outputCapMinUf !== undefined) {
      const voutPad = source?.signals?.VOUT ?? target?.signals?.VOUT;
      const cap = voutPad !== undefined ? capacitanceOnNet(graph, rep.designator, voutPad, source?.signals?.GND) : { net: null, totalUf: 0, caps: [] };
      if (!cap.net) {
        item('output-cap', null, `未能定位 ${rep.designator} 的 VOUT 网络，未校验输出电容要求（${rep.to} 要求 ≥ ${t.outputCapMinUf}µF）`, { requiredUf: t.outputCapMinUf });
      } else {
        if (cap.unknown.length) {
          const detail = `${rep.designator}: ${cap.net} 对地电容已知标称值合计 ${cap.knownUf}µF，${cap.unknown.join('、')} 容值未知，需人工核对`;
          item('output-cap', null, detail, { ...cap, requiredUf: t.outputCapMinUf });
          warnings.push(detail);
          return { items, reasons, warnings };
        }
        const totalUf = cap.totalUf;
        const enough = cap.totalUf + 1e-9 >= Number(t.outputCapMinUf);
        const capsText = cap.caps.map((c) => `${c.designator}=${c.value ?? '?'}`).join('、') || '无';
        const detail = enough
          ? `VOUT 网络 ${cap.net} 对地标称电容合计 ${totalUf}µF（${capsText}），达到档案标称门槛 ${t.outputCapMinUf}µF，实际有效容值与位置需人工确认`
          : `${rep.designator}: VOUT 网络 ${cap.net} 对地标称电容合计 ${totalUf}µF（${capsText}），低于 ${rep.to} 要求的 ≥ ${t.outputCapMinUf}µF，需调整输出电容（设计提示，不阻断）`;
        item('output-cap', enough, detail, { net: cap.net, totalUf, requiredUf: t.outputCapMinUf, caps: cap.caps });
        if (!enough) warnings.push(detail);
      }
    } else if (ldoCtx) {
      item('output-cap', null, `${rep.to} 档案未提供最小输出电容要求，未校验`);
    }
  }

  return { items, reasons, warnings };
}

/**
 * 裁决：逐条检查提议的换型是否在档案内、替代关系是否已登记、封装与信号是否对得上，
 * 并在多器件同时换型时用同一张电源轨假设计算电气约束。
 * 任一条不通过即整单拒绝。
 */
export function adjudicate(plan, graph, profiles) {
  const reasons = [];
  const warnings = [];
  const electricalChecks = [];
  const adjudicated = { replacements: [], pinRemap: [], preserve: plan.preserve ?? [] };

  if (!plan || !Array.isArray(plan.replacements) || plan.replacements.length === 0) {
    return { accepted: false, reasons: ['ChangePlan 未包含 replacements'], adjudicated, pinMap: [], warnings, electricalChecks };
  }
  if (plan.regenerateProject === true || plan.strategy === 'full-regenerate' || plan.rewriteAll === true) {
    reasons.push('ChangePlan 要求整板重新生成，超出记录级改版范围');
  }
  const seenDesignators = new Set();

  const prepared = [];
  for (const r of plan.replacements) {
    if (seenDesignators.has(r.designator)) {
      reasons.push(`位号 ${r.designator} 在 replacements 中重复出现`);
      continue;
    }
    seenDesignators.add(r.designator);
    const matches = [...graph.components.values()].filter((c) => c.designator === r.designator && c.domain === 'sch');
    if (matches.length !== 1) {
      reasons.push(`位号 ${r.designator} 在原理图中匹配到 ${matches.length} 个器件，无法确定改哪一个`);
      continue;
    }
    const comp = matches[0];
    const compName = displayDevice(comp.deviceName);
    const from = r.from ?? compName;
    if (!from || String(from) !== String(compName)) {
      reasons.push(`${r.designator} 工程现状为 ${compName}，与模型所认为的 ${from} 不一致`);
    }
    const sourceProfile = deviceProfile(profiles, from);
    if (!sourceProfile) reasons.push(`原器件 ${from} 不在离线器件档案中，无法核验引脚`);
    const target = deviceProfile(profiles, r.to);
    if (!target) {
      reasons.push(`目标器件 ${r.to} 不在离线器件档案中`);
      continue;
    }
    // 目标型号同样按 aliases 归一（如模型输出带订货后缀的 ME6211C33M5G-N）；后续写入、替代关系匹配、电气核验统一使用规范主键。
    const to = canonicalDeviceName(profiles, r.to) ?? r.to;
    if (to !== r.to) warnings.push(`目标型号 ${r.to} 按器件档案别名归一为 ${to}`);
    const fromCanonical = canonicalDeviceName(profiles, from);
    const allowedPair = profiles.compatibleSubstitutions.some((s) => s.to === to
      && (s.from === from || (fromCanonical && canonicalDeviceName(profiles, s.from) === fromCanonical)));
    if (!allowedPair) reasons.push(`${from} -> ${to} 不在已验证的替代关系表中`);
    if (sourceProfile && !packagesCompatible(sourceProfile, target)) {
      reasons.push(`${from}(${sourceProfile.package}) 与 ${to}(${target.package}) 封装不同`);
    }

    const { mapping, unmapped, remapCount } = mapSignals(from, to, profiles);
    if (!mapping.length) reasons.push(`${from} → ${to} 未提供可核验的信号映射`);
    if (unmapped.length) {
      reasons.push(`${to} 缺少 ${unmapped.length} 个原器件信号：${unmapped.map((u) => u.signal).join(', ')}`);
    }
    if (remapCount > 0) {
      warnings.push(`${from} -> ${to} 有 ${remapCount} 个信号焊盘号变化，将同步改写 PCB PAD_NET`);
      for (const m of mapping.filter((x) => x.changed)) {
        adjudicated.pinRemap.push({ designator: r.designator, ...m });
      }
    }
    const entry = {
      designator: r.designator,
      componentKey: comp.key,
      path: comp.path,
      lineNo: comp.lineNo,
      attrLineNos: comp.attrLineNos,
      id: comp.id,
      from,
      to,
      reason: r.reason ?? '',
      target,
      signalCount: mapping.length,
    };
    adjudicated.replacements.push(entry);
    prepared.push({ r, entry, comp, from, target, source: sourceProfile });
  }

  // 每块 PCB 独立计算电源轨。不同板上同名 3V3、电容和位号不能混算。
  const boards = new Set([...graph.components.values()].filter(c => c.domain === 'pcb').map(c => c.path));
  const railOverrides = new Map();
  for (const path of boards.size ? boards : [null]) {
    const board = { components: new Map([...graph.components].filter(([,c]) => c.path === path)),
      padNets: (graph.padNets ?? []).filter(p => p.path === path) };
    const local = new Map();
    for (const p of prepared) {
      const outV = p.target?.electrical?.outputVoltageV;
      const pad = p.source?.signals?.VOUT ?? p.target?.signals?.VOUT;
      if (outV === undefined || pad === undefined) continue;
      const net = padNetFromGraph(board, p.r.designator, pad);
      if (net) {
        const key = net.trim().toLowerCase();
        if (local.has(key) && local.get(key) !== outV) reasons.push(`${path} ${net} 存在相互冲突的输出电压`);
        local.set(key, Number(outV));
        railOverrides.set(boards.size > 1 ? `${path}::${key}` : key, Number(outV));
      }
    }
    for (const p of prepared) {
      const designator = p.r.designator;
      const instances = [...board.components.values()].filter(c => c.designator === designator);
      if (!instances.length && boards.size > 1) continue;
      if (instances.length > 1) reasons.push(`${path} 存在重复位号 ${designator}，无法确认电气约束`);
      const elec = checkElectrical({ designator, from: p.from, to: p.entry.to }, board, profiles, local);
      electricalChecks.push(...elec.items.map(x => ({ ...x, path })));
      reasons.push(...elec.reasons);
      warnings.push(...elec.warnings);
      const profilePads = new Set(Object.values(p.source?.signals ?? {}).map(String));
      const used = new Set();
      for (const pad of board.padNets) {
        if (!pad.net) continue;
        let id;
        try { id = JSON.parse(pad.id); } catch { continue; }
        if (id?.[0] === 'PAD_NET' && instances.some(c => String(c.id) === String(id[1]))) used.add(String(id[2]));
      }
      const uncovered = [...used].filter(n => !profilePads.has(n)).sort((a,b) => Number(a)-Number(b));
      (p.entry.coverage ??= []).push({ path, connected: used.size, covered: used.size-uncovered.length, uncovered });
      if (uncovered.length) warnings.push(`${designator}（${path}）有 ${uncovered.length} 个已接网焊盘未被档案覆盖，须人工核对：${uncovered.join(', ')}`);
    }
  }

  for (const d of plan.preserve ?? []) {
    if (!['boardOutline', 'layers', 'netNames', 'traces', 'positions', 'designators'].includes(d)) {
      warnings.push(`未知的保留约束项 ${d}，已忽略`);
    }
  }

  return {
    accepted: reasons.length === 0,
    reasons,
    warnings,
    adjudicated,
    pinMap: adjudicated.pinRemap,
    electricalChecks,
    railOverrides: Object.fromEntries(railOverrides),
    signalChecks: adjudicated.replacements.map((r) => ({ designator: r.designator, from: r.from, to: r.to, signalCount: r.signalCount, coverage: r.coverage ?? [] })),
  };
}
