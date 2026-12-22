import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, cpSync } from 'node:fs';
import { join, relative, dirname, extname, sep } from 'node:path';

/** .eprj3 是文件夹工程：业务记录流分布在 sch、pcb、panel 目录下的 .esch2 / .epcb2 / .epan2 文件。 */
export const SOURCE_EXTENSIONS = new Set(['.esch2', '.epcb2', '.epan2']);

/**
 * 官方磁盘行格式：{shell}||{payload}|  + LF
 * shell 至少含 type，通常还含 ticket / id；payload 是该图元类型的字段集合。
 * 真实工程里个别行会把两条记录直接拼接在同一行（缺少换行），这里按 JSON 边界拆开。
 */

/** 从 text[pos] 开始扫描一个 JSON 值的结束位置（pos 必须指向 '{' 或 '['）；失败返回 -1。 */
function scanJsonEnd(text, pos) {
  const open = text[pos];
  if (open !== '{' && open !== '[') return -1;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = pos; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function parseLineSegments(raw, lineNo, allowUnterminated) {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (line === '') return [];
  const records = [];
  let offset = 0;
  let lastEndedWithPipe = false;
  while (offset < line.length) {
    const start = offset;
    // shell
    const shellEnd = scanJsonEnd(line, offset);
    if (shellEnd < 0) throw new Error(`第 ${lineNo} 行：外壳 JSON 解析失败`);
    const shellText = line.slice(offset, shellEnd);
    offset = shellEnd;
    if (line.slice(offset, offset + 2) !== '||') {
      if (!line.endsWith('|')) throw new Error(`第 ${lineNo} 行：记录必须以 "|" 结尾（且使用 LF 换行）`);
      throw new Error(`第 ${lineNo} 行：缺少 "||" 分隔符`);
    }
    offset += 2;
    // payload：空（||| 或行尾）等价于 {}
    let payloadText = '';
    if (offset < line.length && line[offset] !== '|') {
      const payloadEnd = scanJsonEnd(line, offset);
      if (payloadEnd < 0) throw new Error(`第 ${lineNo} 行：JSON 解析失败 - 载荷未闭合`);
      payloadText = line.slice(offset, payloadEnd);
      offset = payloadEnd;
    }
    // 单条记录以 | 结尾；同一行拼接的下一条记录可能缺少结尾符，直接以 { 开头
    let terminated = false;
    if (offset < line.length && line[offset] === '|') { offset += 1; terminated = true; }
    if (!terminated && offset < line.length && !(allowUnterminated || line[offset] === '{')) {
      throw new Error(`第 ${lineNo} 行：记录必须以 "|" 结尾（且使用 LF 换行）`);
    }
    if (offset >= line.length && !terminated && !allowUnterminated) {
      throw new Error(`第 ${lineNo} 行：记录必须以 "|" 结尾（且使用 LF 换行）`);
    }
    let shell;
    let payload;
    try {
      shell = JSON.parse(shellText);
      payload = payloadText === '' ? {} : JSON.parse(payloadText);
    } catch (err) {
      throw new Error(`第 ${lineNo} 行：JSON 解析失败 - ${err.message}`);
    }
    if (!shell || typeof shell.type !== 'string') {
      throw new Error(`第 ${lineNo} 行：外壳缺少 type 字段`);
    }
    // segment 精确到该记录自身的文本；raw 对单条记录行与旧实现保持一致（含行尾 \r）。
    const segment = line.slice(start, offset);
    records.push({ shell, payload, segment, start, end: offset, terminated });
    lastEndedWithPipe = terminated;
  }
  return records.map((r, idx) => {
    const isLast = idx === records.length - 1;
    const raw = line.endsWith('\r') && isLast ? raw : r.segment;
    return { raw, shell: r.shell, payload: r.payload, lineNo, dirty: false, segment: r.segment, indexOnLine: idx, countOnLine: records.length };
  });
}

/** 单条记录解析（保留旧导出；同一行有多条记录时抛错，请使用 parseRecordStream）。 */
export function parseLine(raw, lineNo, allowUnterminated = false) {
  const recs = parseLineSegments(raw, lineNo, allowUnterminated);
  if (recs.length === 0) return null;
  if (recs.length > 1) throw new Error(`第 ${lineNo} 行：包含 ${recs.length} 条拼接记录`);
  return recs[0];
}

export function parseRecordStream(text, path = '<memory>') {
  const lines = text.split('\n');
  // 真实工程里出现过「末尾数据行带换行但漏写结尾 |」的保存结果；只对文件最后一个非空行放宽结尾符要求。
  let lastContent = lines.length - 1;
  while (lastContent > 0 && lines[lastContent].replace(/\r$/, '') === '') lastContent -= 1;
  const records = [];
  for (let i = 0; i < lines.length; i += 1) {
    const isLast = i === lines.length - 1 || i === lastContent;
    for (const rec of parseLineSegments(lines[i], i + 1, isLast)) records.push(rec);
  }
  if (records.length === 0) throw new Error(`${path}：空的记录流`);
  // 保留原始行布局，序列化时非记录行原样写回。
  Object.defineProperty(records, 'lines', { value: lines, enumerable: false, configurable: true });
  return records;
}

function serializeSegment(rec) {
  if (!rec.dirty) return rec.segment ?? rec.raw;
  return `${JSON.stringify(rec.shell)}||${JSON.stringify(rec.payload)}|`;
}

/** 只重新序列化被修改过的行；未改动的行原样返回（含原始行尾 \r）。 */
export function serializeRecord(rec) {
  if (!rec.dirty) return rec.raw;
  const eol = rec.raw.endsWith('\r') ? '\r' : '';
  return `${JSON.stringify(rec.shell)}||${JSON.stringify(rec.payload)}|${eol}`;
}

export function serializeRecordStream(records, options = {}) {
  // 优先按原始行布局逐行重建：未改记录行与非记录行（空行等）原样写回，字节级保持不变。
  if (Array.isArray(records.lines)) {
    const byLine = new Map();
    for (const r of records) {
      if (!byLine.has(r.lineNo)) byLine.set(r.lineNo, []);
      byLine.get(r.lineNo).push(r);
    }
    const out = records.lines.map((raw, i) => {
      const recs = byLine.get(i + 1);
      if (!recs) return raw;
      byLine.delete(i + 1);
      const eol = raw.endsWith('\r') ? '\r' : '';
      const body = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (recs.every((r) => !r.dirty)) return body + eol;
      // 按原始顺序拼接该行所有记录；未改动的记录保留原始片段。
      const ordered = [...recs].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
      return ordered.map(serializeSegment).join('') + eol;
    });
    const extras = [...byLine.values()].flat().sort((a, b) => a.lineNo - b.lineNo);
    if (!extras.length) return out.join('\n');
    // 解析后追加的记录按行号补在末尾。
    const base = out.join('\n');
    const tail = extras.map(serializeSegment).join('\n');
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

/** 返回 Map<relativePath, { text, records, trailingNewline }>。 */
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
  const found = file.records.filter((r) => r.lineNo === lineNo);
  if (!found.length) throw new Error(`找不到第 ${lineNo} 行`);
  if (found.length > 1) throw new Error(`第 ${lineNo} 行包含 ${found.length} 条拼接记录，无法按行定位`);
  const rec = found[0];
  const before = structuredClone(rec.payload);
  Object.assign(rec.payload, patch);
  rec.dirty = true;
  return { lineNo, before, after: structuredClone(rec.payload), reason };
}

export function rewritePayload(file, lineNo, payload, reason) {
  const found = file.records.filter((r) => r.lineNo === lineNo);
  if (!found.length) throw new Error(`找不到第 ${lineNo} 行`);
  if (found.length > 1) throw new Error(`第 ${lineNo} 行包含 ${found.length} 条拼接记录，无法按行定位`);
  const rec = found[0];
  const before = structuredClone(rec.payload);
  rec.payload = payload;
  rec.dirty = true;
  return { lineNo, before, after: structuredClone(payload), reason };
}