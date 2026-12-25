import { canonicalDeviceName } from './pinmap.mjs';

// 只从用户原文或显式参数取授权。模型生成的 intent、解释和改写请求一律不参与。
export function requestScope(request, graph, profiles, allow = []) {
  const refs = new Set([...graph.components.values()].filter(c => c.domain === 'sch').map(c => c.designator.toUpperCase()));
  const known = new Map();
  for (const [name,p] of Object.entries(profiles.devices)) {
    for (const key of [name,...(p.aliases ?? [])]) known.set(key.toUpperCase(),name);
  }
  const targets = new Map(), protectedRefs = new Set(), problems = [];
  const mentioned = new Set(), missing = new Set(), unknown = new Set();
  const text = String(request).normalize('NFKC').toUpperCase();
  const register = (ref,target) => {
    if (targets.has(ref) && targets.get(ref) && target && targets.get(ref) !== target)
      problems.push(`${ref} 的目标型号相互矛盾`);
    targets.set(ref,target ?? targets.get(ref) ?? null);
  };
  const denied = /保持|保留|不动|不变|锁定|禁止|不要|不得|不许|不换|不改|勿改|不修改|别动|无需|KEEP|DO NOT|DON'T|UNCHANGED|LOCK/;
  const action = /更换|替换|换|改为|改成|替代|→|->|REPLACE|SWAP|CHANGE/;
  const chunks = text.split(/[,。;！？!?\n]|(?:同时|并且|然后|以及|但|并)(?=\s*(?:把|将|保持|保留|锁定|不|勿|别|换))/);
  for (const chunk of chunks) {
    const matches = [...chunk.matchAll(/(?<![A-Z0-9_])([A-Z]{1,8}\d{1,6})(?![A-Z0-9_])/g)]
      .filter(m => refs.has(m[1]) || /^(?:U|R|C|D|Q|J|L|Y|LDO|IC)\d+$/.test(m[1]));
    if (!matches.length) continue;
    for (const [i,m] of matches.entries()) {
      const ref = m[1], start = m.index;
      const right = chunk.slice(start + ref.length,matches[i+1]?.index);
      const left = chunk.slice(i ? matches[i-1].index + matches[i-1][1].length : 0,start);
      mentioned.add(ref);
      if (!refs.has(ref)) missing.add(ref);
      if (denied.test(right) || denied.test(left.split(/(?:和|与|、)/).at(-1))) {
        protectedRefs.add(ref);
        continue;
      }
      const match = right.match(/(?:换成|换为|替换为|更换为|改为|改成|换到|→|->|\bTO\b|\bWITH\b)\s*(?:未登记的\s*)?[\x60"'“]*([A-Z0-9][A-Z0-9_.+/-]*)/);
      const target = match?.[1]?.replace(/\.$/,'');
      if (target && !known.has(target)) unknown.add(target);
      if (action.test(chunk)) register(ref, known.get(target) ?? target);
    }
  }
  if (allow.length) {
    const explicit = new Map();
    for (const raw of allow) {
      const [ref,model,...extra] = raw.trim().toUpperCase().split('=');
      if (!ref || !refs.has(ref) || extra.length || (model !== undefined && !known.has(model)) || explicit.has(ref))
        problems.push(`无效或重复的授权 ${raw}`);
      explicit.set(ref,known.get(model) ?? null);
    }
    for (const ref of targets.keys()) if (!explicit.has(ref)) problems.push(`${ref} 不在 --allow 内`);
    for (const [ref,model] of explicit) register(ref,model);
  }
  return { targets, protectedRefs, mentioned, missing, unknown, problems, explicit:allow.length > 0,
    ambiguous: /(?:或|还是|二选一|只分析|只预览|仅分析|不要执行|不执行|仅建议|不要修改|禁止修改|取消改|不要换|不要更换|\bOR\b)/.test(text) };
}

export function authorizePlan(plan, scope, profiles, { planFile, dryRun } = {}) {
  const errors = [...scope.problems];
  const { targets, protectedRefs, mentioned, explicit } = scope;
  const replacements = plan.replacements;
  if (!replacements.length) return [];
  // 人工提供的计划本身是明确授权。原文明确的保护项和 --allow 始终优先。
  if (scope.ambiguous && !dryRun) errors.push('诉求有歧义或包含禁止执行的要求，请先预览并核对计划');
  for (const r of replacements) {
    const d = r.designator.toUpperCase();
    if (protectedRefs.has(d)) errors.push(`${d} 在原文中被明确保护`);
    if (!targets.has(d) && (explicit || targets.size || (!planFile && (!dryRun || mentioned.size))))
      errors.push(`${d} 未获改版授权，请先 --dry-run 或用 --allow 指定位号与目标`);
    const target = targets.get(d);
    if (target && target !== (canonicalDeviceName(profiles,r.to) ?? r.to.toUpperCase()))
      errors.push(`${d} 要求 ${target}，计划却指定 ${r.to}`);
    if (!target && !explicit && !planFile && !dryRun)
      errors.push(`${d} 的目标型号无法唯一确定，请先预览或使用 --allow ${d}=型号`);
  }
  if (!planFile || explicit || targets.size) {
    for (const ref of targets.keys()) if (!replacements.some(r=>r.designator.toUpperCase()===ref))
      errors.push(`提议遗漏了指定的 ${ref}`);
  }
  return [...new Set(errors)];
}
