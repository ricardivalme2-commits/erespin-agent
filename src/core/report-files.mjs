import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// JSON 与 Markdown 共用一批备份号。独占创建可保护预检之后才出现的同名文件。
export function writeReportFiles(paths, report, markdown, replace = false) {
  const entries = [[paths.jsonPath, JSON.stringify(report,null,2)], [paths.mdPath,markdown]];
  const backups = [], created = [];
  const suffix = '.erespin-old-' + Date.now() + '-' + randomUUID();
  try {
    for (const [file] of entries) {
      mkdirSync(dirname(file),{recursive:true});
      if (!existsSync(file)) continue;
      if (!replace || !lstatSync(file).isFile()) throw new Error(`报告文件已存在，已保留 ${file}`);
      const backup = file + suffix;
      renameSync(file,backup);
      backups.push({ file, backup });
    }
    for (const [file,contents] of entries) {
      writeFileSync(file,contents,{encoding:'utf8',flag:'wx'});
      created.push(file);
    }
    return backups;
  } catch (error) {
    for (const file of created) unlinkSync(file);
    for (const {file,backup} of backups.reverse()) if (!existsSync(file)) renameSync(backup,file);
    throw error;
  }
}
