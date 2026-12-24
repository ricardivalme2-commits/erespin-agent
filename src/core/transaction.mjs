import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cloneProject, loadProject, writeProject, serializeRecordStream } from './records.mjs';

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const end = Date.now() + ms; while (Date.now() < end) { /* 忙等兜底 */ } }
}

/** Windows 上目录 rename/rm 偶发被索引或杀毒占用，短暂重试。 */
function withFsRetry(fn, attempts = 6) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try { return fn(); }
    catch (err) {
      last = err;
      if (!RETRY_CODES.has(err.code) || i === attempts - 1) throw err;
      sleepSync(80 * (i + 1));
    }
  }
  throw last;
}

const renameWithRetry = (from, to) => withFsRetry(() => renameSync(from, to));
const rmrf = (path) => withFsRetry(() => rmSync(path, { recursive: true, force: true }));

/** 写入先发生在临时副本上；复验不通过或抛异常时删除副本，原工程不动。 */
export async function withTransaction(sourceRoot, targetRoot, work, options = {}) {
  const { dryRun = false, keepWorkDir = false, replaceOutput = false } = options;
  const sourceAbs = resolve(sourceRoot);
  const targetAbs = resolve(targetRoot);
  const isInside = (parent, child) => {
    const rel = relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  };
  if (isInside(sourceAbs, targetAbs) || isInside(targetAbs, sourceAbs)) {
    const same = sourceAbs === targetAbs;
    return {
      committed: false,
      rolledBack: true,
      reason: same ? '输出目录不能与输入工程目录相同' : '输出目录与输入工程目录不能互相包含',
      changeLog: [],
      verification: null,
    };
  }
  if (!dryRun && existsSync(targetAbs) && !replaceOutput) {
    return { committed: false, rolledBack: true, reason: '输出目录已存在，请选择新目录或显式启用 --replace-output', changeLog: [], verification: null };
  }
  const tmp = join(dirname(targetAbs), `.erespin-tmp-${process.pid}-${Date.now()}`);
  let result;
  try {
    cloneProject(sourceRoot, tmp);
    const files = loadProject(tmp);
    result = await work(files, tmp);
    if (result?.rollback) {
      if (!keepWorkDir) rmrf(tmp);
      return { committed: false, rolledBack: true, reason: result.rollbackReason ?? '复验未通过', ...result };
    }
    if (dryRun) {
      const preview = {};
      for (const [rel, file] of files) preview[rel] = serializeRecordStream(file.records, { trailingNewline: file.trailingNewline });
      if (!keepWorkDir) rmrf(tmp);
      return { committed: false, dryRun: true, preview, ...result };
    }
    writeProject(tmp, files);
    mkdirSync(dirname(targetRoot), { recursive: true });
    let archived = null;
    if (existsSync(targetRoot)) {
      if (!replaceOutput) throw new Error('提交时输出目录已存在，已停止写入');
      archived = `${targetRoot}.erespin-old-${Date.now()}`;
      if (existsSync(archived)) throw new Error('输出备份目录已存在，请稍后重试');
      renameWithRetry(targetRoot, archived);
    }
    try {
      renameWithRetry(tmp, targetRoot);
    } catch (err) {
      // 提交失败：把旧输出目录换回原位，临时副本由外层 catch 清理。
      if (archived && existsSync(archived) && !existsSync(targetRoot)) renameWithRetry(archived, targetRoot);
      throw err;
    }
    return { committed: true, outputDir: targetRoot, backupDir: archived, ...result };
  } catch (err) {
    try { rmrf(tmp); } catch { /* 临时副本留给系统清理 */ }
    return { committed: false, rolledBack: true, reason: err.message, error: err };
  }
}
