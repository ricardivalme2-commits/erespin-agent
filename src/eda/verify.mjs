import { join } from 'node:path';
import { loadProject } from '../core/records.mjs';
import { buildGraph, semanticDiff } from '../core/graph.mjs';
import { assertLocks } from '../core/locks.mjs';
import { formatValidate } from './cli.mjs';

function checkBom(afterGraph, adjudication) {
  const items = [];
  for (const rep of adjudication?.replacements ?? []) {
    const comp = [...afterGraph.components.values()].find((c) => c.designator === rep.designator && c.domain === 'sch');
    const ok = Boolean(comp) && String(comp.deviceName) === String(rep.to) && String(comp.supplierPart) === String(rep.target.supplierPart);
    items.push({
      designator: rep.designator,
      expected: { device: rep.to, supplierPart: rep.target.supplierPart },
      actual: comp ? { device: comp.deviceName, supplierPart: comp.supplierPart } : null,
      ok,
    });
  }
  return { passed: items.every((i) => i.ok), items };
}

/**
 * 闭环复验四件事，任何一件不过都不算完成改版：
 *  1. 官方 format validate 校验改版后的每一份记录流；
 *  2. 约束锁定：所有改动都必须在 ECO 授权清单里；
 *  3. 网表保留：网络名集合不增不减；
 *  4. BOM 联动：型号与立创编号与目标器件档案一致。
 */
export function verifyProject({ root, beforeGraph, locks, changeLog, adjudication }) {
  const files = loadProject(root);
  const afterGraph = buildGraph(files);
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const cliValidation = [];
  for (const rel of files.keys()) {
    const r = formatValidate(join(root, rel));
    cliValidation.push({
      file: rel,
      ok: r.ok,
      skipped: Boolean(offline && r.unavailable),
      unavailable: Boolean(r.unavailable),
      errorCount: r.errorCount,
      infoCount: r.infoCount,
      command: r.command,
      errors: r.problems.filter((p) => p.severity === 'error').slice(0, 5),
    });
  }
  const lockCheck = assertLocks(beforeGraph, afterGraph, locks, files, changeLog);
  const diff = semanticDiff(beforeGraph, afterGraph);
  const netlistCheck = {
    passed: diff.addedNets.length === 0 && diff.removedNets.length === 0,
    addedNets: diff.addedNets,
    removedNets: diff.removedNets,
  };
  const bomCheck = checkBom(afterGraph, adjudication);
  const cliOk = cliValidation.every((x) => x.ok || x.skipped);
  const passed = cliOk && lockCheck.passed && netlistCheck.passed && bomCheck.passed;
  return { passed, mode: offline ? 'offline' : 'live', cliValidation, lockCheck, netlistCheck, bomCheck, semanticDiff: diff, afterGraph };
}
