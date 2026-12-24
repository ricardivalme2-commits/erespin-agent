// 校验仓库报告契约使用的 JSON Schema 关键字子集。
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('../schemas/eco-report.schema.json', import.meta.url), 'utf8'));
function typeMatches(type, value) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}
export function validateReport(report) {
  const errors = [];
  function visit(rule, value, path) {
    if (rule.type && !(Array.isArray(rule.type) ? rule.type : [rule.type]).some((t) => typeMatches(t, value))) {
      errors.push(`${path} 类型不匹配`); return;
    }
    if ('const' in rule && value !== rule.const) errors.push(`${path} 常量不匹配`);
    if (rule.enum && !rule.enum.includes(value)) errors.push(`${path} 不在允许值中`);
    if (typeof value === 'number' && rule.minimum !== undefined && value < rule.minimum) errors.push(`${path} 小于最小值`);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const key of rule.required ?? []) if (!(key in value)) errors.push(`${path}.${key} 缺失`);
      for (const [key, sub] of Object.entries(rule.properties ?? {})) if (key in value) visit(sub, value[key], `${path}.${key}`);
    }
    if (Array.isArray(value) && rule.items) value.forEach((item, i) => visit(rule.items, item, `${path}[${i}]`));
  }
  visit(schema, report, '$');
  return { valid: errors.length === 0, errors };
}
