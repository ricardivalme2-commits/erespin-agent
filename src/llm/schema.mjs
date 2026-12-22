/** ChangePlan 是模型的唯一输出，只含改版提议，不含任何写板指令。 */

const ALLOWED_KEYS = new Set(['intent', 'replacements', 'preserve', 'risks', 'summary', 'strategy']);
const FORBIDDEN_KEYS = ['regenerateProject', 'rewriteAll', 'fullProject', 'newProject'];

/** 有些模型会把型号引用写成器件对象或 JSON 字符串，这里还原成纯型号。 */
function normalizeDeviceRef(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text.startsWith('{')) return text;
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
  } catch { /* 保留原值，由后续校验报错 */ }
  return text;
}

export function validateChangePlan(plan, graph) {
  const errors = [];
  const warnings = [];
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return { valid: false, errors: ['ChangePlan 必须是 JSON 对象'], warnings, plan: null };
  }

  for (const key of FORBIDDEN_KEYS) {
    if (plan[key]) errors.push(`ChangePlan 含禁止字段 ${key}：本工具不接受整板重新生成`);
  }
  if (plan.strategy && String(plan.strategy).includes('regenerat')) errors.push('strategy 含整板重新生成语义');
  for (const key of Object.keys(plan)) {
    if (!ALLOWED_KEYS.has(key) && !FORBIDDEN_KEYS.includes(key)) {
      errors.push(`ChangePlan 含不支持的字段 ${key}（支持：intent / replacements / preserve / risks / summary）`);
    }
  }
  if (typeof plan.intent !== 'string' || !plan.intent.trim()) errors.push('缺少 intent（改版意图）');

  if (!Array.isArray(plan.replacements)) {
    errors.push('replacements 必须是数组');
  } else if (plan.replacements.length === 0) {
    // 模型可以选择不改；这种情况交给裁决层给出拒绝结论，不算 Schema 错误。
    warnings.push('replacements 为空：视为模型未提出可执行方案，交由裁决层拒绝');
  } else {
    const known = new Set([...graph.components.values()].filter((c) => c.domain === 'sch').map((c) => c.designator));
    const seen = new Set();
    plan.replacements.forEach((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`replacements[${i}] 不是对象`); return; }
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
        if (seen.has(r.designator)) errors.push(`replacements[${i}].designator=${r.designator} 重复出现`);
        seen.add(r.designator);
      }
      for (const k of ['coordinates', 'route', 'placement']) {
        if (r[k] !== undefined) warnings.push(`replacements[${i}].${k} 属于布局/布线建议，本工具不执行`);
      }
    });
  }
  if (plan.preserve !== undefined && !Array.isArray(plan.preserve)) errors.push('preserve 必须是数组');
  if (plan.risks !== undefined && !Array.isArray(plan.risks)) errors.push('risks 必须是数组');

  return { valid: errors.length === 0, errors, warnings, plan };
}

export function extractJson(content) {
  let text = String(content ?? '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  try { return JSON.parse(text); } catch { /* 尝试从文本中截取对象 */ }

  const start = text.indexOf('{');
  if (start < 0) throw new Error('模型输出中没有找到 JSON 对象');
  // 括号配平扫描，跳过字符串内的括号与转义。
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
