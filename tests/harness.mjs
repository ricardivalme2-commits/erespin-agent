import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE = join(ROOT, 'fixtures', 'baseline');
export const SCENARIOS = join(ROOT, 'fixtures', 'scenarios');
// 每次测试使用独立目录，避免覆盖已有工程输出。
export const OUT = join(ROOT, 'out', `test-${process.pid}-${Date.now()}`);

export function assert(condition, message) {
  if (!condition) throw new Error(`断言失败：${message}`);
}

export function hashDir(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      if (name.startsWith('.erespin-') || name === 'node_modules') continue;
      const full = join(d, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, r);
      else out[r] = createHash('sha256').update(readFileSync(full)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}

export function sameDir(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => a[k] === b[k]);
}

export function json(rel) {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
}
