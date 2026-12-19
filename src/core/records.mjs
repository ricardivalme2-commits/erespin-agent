import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, cpSync } from 'node:fs';
import { join, relative, dirname, extname, sep } from 'node:path';

/** .eprj3 是文件夹工程：业务记录流分布在 sch、pcb、panel 目录下的 .esch2 / .epcb2 / .epan2 文件。 */
export const SOURCE_EXTENSIONS = new Set(['.esch2', '.epcb2', '.epan2']);

/**
 * 官方磁盘行格式：{shell}||{payload}|  + LF
 * shell 至少含 type，通常还含 ticket / id；payload 是该图元类型的字段集合。
 */
export function parseLine(raw, lineNo, allowUnterminated = false) {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (line === '') return null;
  let body;
  if (line.endsWith('|')) {
    body = line.slice(0, -1);
  } else if (allowUnterminated) {
    // 官方 format validate 认可末行无终止符、无末尾 LF 的写法，因此末行放宽；
    // 中间行仍严格要求终止符，避免掩盖真正损坏的记录。
    body = line;
  } else {
    throw new Error(`第 ${lineNo} 行：记录必须以 "|" 结尾（且使用 LF 换行）`);
  }
  const splitAt = body.indexOf('||');
  if (splitAt < 0) throw new Error(`第 ${lineNo} 行：缺少 "||" 分隔符`);
  let shell, payload;
  const payloadText = body.slice(splitAt + 2);
  try {
    shell = JSON.parse(body.slice(0, splitAt));
    // 空 payload 可写成 `shell|||`（终止符前多一个 "|"），等价于空对象 {}。
    payload = payloadText === '' || payloadText === '|' ? {} : JSON.parse(payloadText);
  } catch (err) {
    throw new Error(`第 ${lineNo} 行：JSON 解析失败 - ${err.message}`);
  }
  if (!shell || typeof shell.type !== 'string') {
    throw new Error(`第 ${lineNo} 行：外壳缺少 type 字段`);
  }
  return { raw, shell, payload, lineNo, dirty: false };
}

export function parseRecordStream(text, path = '<memory>') {
  const lines = text.split('\n');
  const records = [];
  for (let i = 0; i < lines.length; i += 1) {
    const isLast = i === lines.length - 1;
    const rec = parseLine(lines[i], i + 1, isLast);
    if (rec) records.push(rec);
  }
  if (records.length === 0) throw new Error(`${path}：空的记录流`);
  // 保留原始行布局（包括空行与行尾状态），序列化时非记录行原样写回，避免“改写后空行消失”。
  Object.defineProperty(records, 'lines', { value: lines, enumerable: false, configurable: true });
  return records;
}

/**
 * 只重新序列化被修改过的行；未改动的行原样返回（含原始行尾 \r），
 * 保证 git diff 只显示真实改动、CRLF 文件不会被整份改写为 LF。
 */
export function serializeRecord(rec) {
  if (!rec.dirty) return rec.raw;
  const eol = rec.raw.endsWith('\r') ? '\r' : '';
  return `${JSON.stringify(rec.shell)}||${JSON.stringify(rec.payload)}|${eol}`;
}

export function serializeRecordStream(records, options = {}) {
  // 优先按原始行布局逐行重建：未改记录行与非记录行（空行等）原样写回，字节级保持不变。
  if (Array.isArray(records.lines)) {
    const byLine = new Map(records.map((r) => [r.lineNo, r]));
    const out = records.lines.map((raw, i) => {
      const rec = byLine.get(i + 1);
      if (!rec) return raw;
      byLine.delete(i + 1);
      return serializeRecord(rec);
    });
    const extras = [...byLine.values()].sort((a, b) => a.lineNo - b.lineNo);
    if (!extras.length) return out.join('\n');
    // 解析后才追加的记录（如测试构造的合成记录）按行号补在末尾，不因固定行布局而丢失。
    const base = out.join('\n');
    const tail = extras.map(serializeRecord).join('\n');
    return base.endsWith('\n') ? `${base}${tail}\n` : `${base}\n${tail}`;
  }
  const trailingNewline = options.trailingNewline !== false;
  return `${records.map(serializeRecord).join('\n')}${trailingNewline ? '\n' : ''}`;
}

/** 一个 .esch2 文件内可含多份文档，每份以 DOCHEAD 开头。 */
export function documentsOf(records, path) {
  const docs = [];
  let current = null;
  for (const rec of records) {
    if (rec.shell.type === 'DOCHEAD') {
      current = {
        path,
        docType: rec.payload.docType,
        uuid: rec.payload.uuid,
        headLine: rec.lineNo,
        records: [rec],
      };
      docs.push(current);
    } else if (current) {
      current.records.push(rec);
    }
  }
  return docs;
}

function walk(dir, root, out) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.erespin-') || name === 'node_modules' || name === '.git') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, root, out);
    else if (SOURCE_EXTENSIONS.has(extname(name))) out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}

export function scanProject(root) {
  return walk(root, root, []).sort();
}

/** 列出工程目录内所有文件（相对路径，含 .eprj3 索引与 .ecfg 等非记录流文件），用于输出冲突检查。 */
export function listProjectFiles(root) {
  const out = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.erespin-') || name === 'node_modules' || name === '.git') continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) visit(full);
      else out.push(relative(root, full).split(sep).join('/'));
    }
  };
  visit(root);
  return out.sort();
}

/** 返回 Map<relativePath, { text, records, trailingNewline }>；调用方直接当 Map 使用。 */
export function loadProject(root) {
  const files = new Map();
  for (const rel of scanProject(root)) {
    const text = readFileSync(join(root, rel), 'utf8');
    files.set(rel, { text, records: parseRecordStream(text, rel), trailingNewline: text.endsWith('\n') });
  }
  if (files.size === 0) throw new Error(`${root} 下没有找到 .esch2 / .epcb2 / .epan2 记录流`);
  return files;
}

export function writeProject(targetRoot, files) {
  for (const [rel, file] of files) {
    const dest = join(targetRoot, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, serializeRecordStream(file.records, { trailingNewline: file.trailingNewline }), 'utf8');
  }
}

/** 复制完整工程目录（含 .eprj3 索引、.ecfg 等非记录流文件），保持工程可打开。 */
export function cloneProject(srcRoot, dstRoot) {
  cpSync(srcRoot, dstRoot, {
    recursive: true,
    filter: (p) => !p.split(sep).some((s) => s.startsWith('.erespin-') || s === 'node_modules'),
  });
}

export function markDirty(file, lineNo, patch, reason) {
  const rec = file.records.find((r) => r.lineNo === lineNo);
  if (!rec) throw new Error(`找不到第 ${lineNo} 行`);
  const before = structuredClone(rec.payload);
  Object.assign(rec.payload, patch);
  rec.dirty = true;
  return { lineNo, before, after: structuredClone(rec.payload), reason };
}

export function rewritePayload(file, lineNo, payload, reason) {
  const rec = file.records.find((r) => r.lineNo === lineNo);
  if (!rec) throw new Error(`找不到第 ${lineNo} 行`);
  const before = structuredClone(rec.payload);
  rec.payload = payload;
  rec.dirty = true;
  return { lineNo, before, after: structuredClone(payload), reason };
}