/** ChangePlan 是模型唯一被允许输出的东西；它不含任何写板指令。 */
const FORBIDDEN_KEYS = ['regenerateProject', 'rewriteAll', 'fullProject', 'newProject'];

/** 兼容不同模型的输出习惯：把误填成器件对象 JSON 的型号引用还原成纯型号。不改变裁决严格性。 */
function normalizeDeviceRef(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text.startsWith('{')) return text;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  } catch { /* 保留原值，交由校验给出错误 */ }
  return text;
}

export function validateChangePlan(plan, graph) {
  const errors = [];
  const warnings = [];
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { valid: false, errors: ['ChangePlan 必须是 JSON 对象'], warnings, plan: null };

  for (const key of FORBIDDEN_KEYS) {
    if (plan[key]) errors.push(`ChangePlan 含禁止字段 ${key}：本工具不接受整板重新生成`);
  }
  if (plan.strategy && String(plan.strategy).includes('regenerat')) errors.push('strategy 含整板重新生成语义');
  if (typeof plan.intent !== 'string' || !plan.intent.trim()) errors.push('缺少 intent（改版意图）');
  if (!Array.isArray(plan.replacements)) {
    errors.push('replacements 必须是数组');
  } else if (plan.replacements.length === 0) {
    // 与提示词一致：模型找不到可行方案时允许输出空数组，由裁决层给出「未提出可执行方案」的明确拒绝，而不是判 Schema 失败。
    warnings.push('replacements 为空：视为模型主动放弃改版，交由裁决层拒绝');
  } else {
    const known = new Set([...graph.components.values()].filter((c) => c.domain === 'sch').map((c) => c.designator));
    const seen = new Set();
    plan.replacements.forEach((r, i) => {
      if (!r || typeof r !== 'object') { errors.push(`replacements[${i}] 不是对象`); return; }
      for (const k of ['from', 'to']) {
        const normalized = normalizeDeviceRef(r[k]);
        if (normalized !== r[k]) {
          warnings.push(`replacements[${i}].${k} 已从器件对象 JSON 规范化为型号 ${normalized}`);
          r[k] = normalized;
        }
      }
      for (const k of ['designator', 'from', 'to']) {
        if (typeof r[k] !== 'string' || !r[k].trim()) errors.push(`replacements[${i}].${k} 必须是非空字符串`);
      }
      if (r.designator && !known.has(r.designator)) errors.push(`replacements[${i}].designator=${r.designator} 不在工程位号集合中`);
      if (r.designator) {
        if (seen.has(r.designator)) errors.push(`replacements[${i}].designator=${r.designator} 重复出现，拒绝相互冲突的多条改版`);
        seen.add(r.designator);
      }
      if (r.coordinates || r.route || r.placement) warnings.push(`replacements[${i}] 含布局/布线建议，将被内核忽略`);
    });
  }
  if (plan.pinRemap !== undefined) {
    if (!Array.isArray(plan.pinRemap)) errors.push('pinRemap 必须是数组');
    else plan.pinRemap.forEach((p, i) => {
      for (const k of ['designator', 'signal', 'fromPad', 'toPad']) {
        if (p?.[k] === undefined) errors.push(`pinRemap[${i}].${k} 缺失`);
      }
    });
  }
  if (plan.recompute !== undefined && !Array.isArray(plan.recompute)) {
    errors.push('recompute 必须是数组');
  } else if (Array.isArray(plan.recompute) && plan.recompute.length > 0) {
    // recompute 不在内核实现范围内：只允许空数组 []。不得在 Schema 层过滤条目后再放行——
    // 缺字段的不完整条目（如只有 designator/key）一旦被过滤成空数组就会绕过裁决拒绝。
    // 这里保留原始数组原样交给裁决层，任何非空 recompute 请求（无论是否完整）都明确拒绝。
    const incomplete = plan.recompute.filter((rc) => !(rc && typeof rc === 'object' && !Array.isArray(rc)
      && rc.designator && rc.key && rc.formula !== undefined)).length;
    if (incomplete > 0) {
      warnings.push(`recompute 含 ${incomplete} 条字段不完整的条目：内核不执行公式重算，将继续交给裁决层明确拒绝，不会静默忽略或过滤为通过`);
    }
  }
  if (plan.preserve !== undefined && !Array.isArray(plan.preserve)) errors.push('preserve 必须是数组');

  const allowed = new Set(['intent', 'replacements', 'pinRemap', 'recompute', 'preserve', 'risks', 'summary', ...FORBIDDEN_KEYS, 'strategy']);
  for (const k of Object.keys(plan)) if (!allowed.has(k)) warnings.push(`未知字段 ${k} 已忽略`);

  return { valid: errors.length === 0, errors, warnings, plan };
}

export function extractJson(content) {
  let text = String(content ?? '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  try { return JSON.parse(text); } catch { /* 继续尝试从文本中提取对象 */ }

  const start = text.indexOf('{');
  if (start < 0) throw new Error('模型输出中没有找到 JSON 对象');
  // 括号配平扫描：正确处理字符串内的括号与转义，避免把后文里的 } 一起包进来。
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); }
        catch (err) { throw new Error(`模型输出的 JSON 对象无法解析：${err.message}`); }
      }
    }
  }
  throw new Error('模型输出中的 JSON 对象不完整（可能被截断）');
}