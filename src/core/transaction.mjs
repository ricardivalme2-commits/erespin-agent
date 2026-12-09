import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cloneProject, loadProject, writeProject, serializeRecordStream } from './records.mjs';

/**
 * 事务式改版：所有写入先发生在临时副本上；复验不通过或抛异常时删除副本，
 * 原始工程一个字节都不会变。这是「AI 直接改工程文件」最需要的安全护栏。
 */
export async function withTransaction(sourceRoot, targetRoot, work, options = {}) {
  const { dryRun = false, keepWorkDir = false } = options;
  const tmp = join(dirname(targetRoot), `.erespin-tmp-${process.pid}-${Date.now()}`);
  cloneProject(sourceRoot, tmp);
  try {
    const files = loadProject(tmp);
    const result = await work(files, tmp);
    if (result?.rollback) {
      if (!keepWorkDir) rmSync(tmp, { recursive: true, force: true });
      return { committed: false, rolledBack: true, reason: result.rollbackReason ?? '复验未通过', ...result };
    }
    if (dryRun) {
      const preview = {};
      for (const [rel, file] of files) preview[rel] = serializeRecordStream(file.records);
      if (!keepWorkDir) rmSync(tmp, { recursive: true, force: true });
      return { committed: false, dryRun: true, preview, ...result };
    }
    writeProject(tmp, files);
    mkdirSync(dirname(targetRoot), { recursive: true });
    if (existsSync(targetRoot)) {
      const archived = `${targetRoot}.erespin-old-${Date.now()}`;
      renameSync(targetRoot, archived);
      result.archivedPreviousTarget = archived;
    }
    renameSync(tmp, targetRoot);
    return { committed: true, outputDir: targetRoot, ...result };
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    return { committed: false, rolledBack: true, reason: err.message, error: err };
  }
}
