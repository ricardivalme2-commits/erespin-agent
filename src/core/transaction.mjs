import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cloneProject, loadProject, writeProject, serializeRecordStream } from './records.mjs';

/**
 * 事务式改版：所有写入先发生在临时副本上；复验不通过或抛异常时删除副本，
 * 原始工程一个字节都不会变。这是「AI 直接改工程文件」最需要的安全护栏。
 */
export async function withTransaction(sourceRoot, targetRoot, work, options = {}) {
  const { dryRun = false, keepWorkDir = false } = options;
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
      reason: same ? '输出目录不能与输入工程目录相同，已拒绝写入以保护原工程' : '输出目录与输入工程目录不能互相包含，已拒绝写入以保护原工程',
      changeLog: [],
      verification: null,
    };
  }
  const tmp = join(dirname(targetAbs), `.erespin-tmp-${process.pid}-${Date.now()}`);
  let result;
  try {
    cloneProject(sourceRoot, tmp);
    const files = loadProject(tmp);
    result = await work(files, tmp);
    if (result?.rollback) {
      if (!keepWorkDir) rmSync(tmp, { recursive: true, force: true });
      return { committed: false, rolledBack: true, reason: result.rollbackReason ?? '复验未通过', ...result };
    }
    if (dryRun) {
      const preview = {};
      for (const [rel, file] of files) preview[rel] = serializeRecordStream(file.records, { trailingNewline: file.trailingNewline });
      if (!keepWorkDir) rmSync(tmp, { recursive: true, force: true });
      return { committed: false, dryRun: true, preview, ...result };
    }
    writeProject(tmp, files);
    mkdirSync(dirname(targetRoot), { recursive: true });
    let archived = null;
    if (existsSync(targetRoot)) {
      archived = `${targetRoot}.erespin-old-${Date.now()}`;
      renameSync(targetRoot, archived);
    }
    try {
      renameSync(tmp, targetRoot);
    } catch (err) {
      // 提交阶段失败：尽力把旧输出目录恢复回原位，再把临时副本清掉。
      if (archived && existsSync(archived) && !existsSync(targetRoot)) renameSync(archived, targetRoot);
      throw err;
    }
    if (archived) result.archivedPreviousTarget = archived;
    return { committed: true, outputDir: targetRoot, ...result };
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    return { committed: false, rolledBack: true, reason: err.message, error: err };
  }
}