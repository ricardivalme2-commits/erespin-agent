import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

export function loadProfiles(path = join(here, '../../profiles/devices.json')) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 以「信号名」为桥做确定性引脚映射，完全不依赖模型的坐标/引脚猜测。 */
export function mapSignals(fromDevice, toDevice, profiles) {
  const from = profiles.devices[fromDevice];
  const to = profiles.devices[toDevice];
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

/**
 * 确定性裁决层：模型只有「提议权」，没有「写板权」。
 * 任何一条不通过即整单拒绝，绝不产生半成品工程。
 */
export function adjudicate(plan, graph, profiles) {
  const reasons = [];
  const warnings = [];
  const adjudicated = { replacements: [], pinRemap: [], recompute: [], preserve: plan.preserve ?? [] };

  if (!plan || !Array.isArray(plan.replacements) || plan.replacements.length === 0) {
    return { accepted: false, reasons: ['ChangePlan 未包含任何可执行的 replacements（模型未给出档案内可行方案），已拒绝'], adjudicated, pinMap: [], warnings };
  }
  if (plan.regenerateProject === true || plan.strategy === 'full-regenerate' || plan.rewriteAll === true) {
    reasons.push('ChangePlan 要求整板重新生成；本工具只允许记录级精准增量改版');
  }
  if (Array.isArray(plan.pinRemap) && plan.pinRemap.length) {
    warnings.push('模型给出的 pinRemap 已忽略：焊盘重映射只信任离线器件档案的确定性裁决');
  }
  const seenDesignators = new Set();

  for (const r of plan.replacements) {
    if (seenDesignators.has(r.designator)) {
      reasons.push(`位号 ${r.designator} 在 replacements 中重复出现，拒绝相互冲突的多条改版`);
      continue;
    }
    seenDesignators.add(r.designator);
    const matches = [...graph.components.values()].filter((c) => c.designator === r.designator && c.domain === 'sch');
    if (matches.length !== 1) {
      reasons.push(`位号 ${r.designator} 在原理图中匹配到 ${matches.length} 个器件，拒绝模糊改版`);
      continue;
    }
    const comp = matches[0];
    const from = r.from ?? comp.deviceName;
    if (!from || String(from) !== String(comp.deviceName)) {
      reasons.push(`${r.designator} 工程现状为 ${comp.deviceName}，与模型所认为的 ${from} 不一致`);
    }
    if (!profiles.devices[from]) reasons.push(`原器件 ${from} 不在离线器件档案中，无法核验引脚`);
    const target = profiles.devices[r.to];
    if (!target) {
      reasons.push(`目标器件 ${r.to} 不在离线器件档案中，禁止凭空改板（模型可能产生了幻觉）`);
      continue;
    }
    const allowedPair = profiles.compatibleSubstitutions.some((s) => s.from === from && s.to === r.to);
    if (!allowedPair) reasons.push(`${from} -> ${r.to} 不在已验证的替代关系表中，需先补充实测档案`);
    if (profiles.devices[from] && profiles.devices[from].package !== target.package) {
      reasons.push(`${from}(${profiles.devices[from].package}) 与 ${r.to}(${target.package}) 封装不同，超出精准增量改版范围`);
    }

    const { mapping, unmapped, remapCount } = mapSignals(from, r.to, profiles);
    if (unmapped.length) {
      reasons.push(`${r.to} 缺少 ${unmapped.length} 个原器件信号：${unmapped.map((u) => u.signal).join(', ')}`);
    }
    if (remapCount > 0) {
      warnings.push(`${from} -> ${r.to} 有 ${remapCount} 个信号焊盘号变化，将同步改写 PCB PAD_NET`);
      for (const m of mapping.filter((x) => x.changed)) {
        adjudicated.pinRemap.push({ designator: r.designator, ...m });
      }
    }
    adjudicated.replacements.push({
      designator: r.designator,
      componentKey: comp.key,
      path: comp.path,
      lineNo: comp.lineNo,
      attrLineNos: comp.attrLineNos,
      id: comp.id,
      from,
      to: r.to,
      reason: r.reason ?? '',
      target,
      signalCount: mapping.length,
    });
  }

  for (const rc of plan.recompute ?? []) {
    if (!rc.designator || !rc.key || rc.formula === undefined) {
      reasons.push('recompute 条目缺少 designator / key / formula');
      continue;
    }
    const comp = [...graph.components.values()].find((c) => c.designator === rc.designator && c.domain === 'sch');
    if (!comp) { reasons.push(`recompute 指向不存在的位号 ${rc.designator}`); continue; }
    adjudicated.recompute.push({ ...rc, path: comp.path });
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
    signalChecks: adjudicated.replacements.map((r) => ({ designator: r.designator, from: r.from, to: r.to, signalCount: r.signalCount })),
  };
}