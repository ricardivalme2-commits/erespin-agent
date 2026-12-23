import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProject } from './records.mjs';
import { buildGraph } from './graph.mjs';
import { harvestDevicePackage } from '../eda/library.mjs';
import { preparePinCompatiblePackage, applyDeviceRebind, verifyRebind } from './rebind.mjs';
import { deviceProfile } from './pinmap.mjs';
import { validateFile, checkResidualReferences } from '../eda/verify.mjs';
import { collectEditorDrc, buildEditorDrcReport } from '../eda/drc.mjs';

/**
 * 已提交输出的可选第二阶段：器件库重绑。
 * 1) 通过本机编辑器库检索找到目标器件（按立创编号），在工程副本里放置后采集编辑器自己写入的 SYMBOL/DEVICE 文档；
 * 2) 构造 pin 兼容包（沿用原符号图形、克隆新符号文档、器件文档用目标器件真实属性、复用封装文档）；
 * 3) 把新器件/符号文档写入工程并切换目标器件的库引用；
 * 4) 复验：语义不变（仅目标位号器件字段变化）、官方校验无新增错误、编辑器 DRC 无新增违规；
 *    任一项不通过则恢复原输出（保留记录级元数据改版），并如实报告。
 */
export function runLibraryRebindStage({
  outputDir, replacements, profiles, baselineGraph, preRebindGraph, cliBaseline, editorDrcBaseline, editorCheck = false,
}) {
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const files = loadProject(outputDir);
  const tasks = [];
  const failures = [];
  for (const rep of replacements) {
    const targetProfile = deviceProfile(profiles, rep.to);
    const lcsc = targetProfile?.supplierPart;
    if (!lcsc) {
      failures.push({ designator: rep.designator, stage: 'profile', reason: `目标器件 ${rep.to} 缺少立创编号` });
      continue;
    }
    const harvest = harvestDevicePackage({ projectRoot: outputDir, schRel: rep.path, lcsc });
    if (!harvest.ok) {
      failures.push({ designator: rep.designator, stage: 'harvest', reason: harvest.reason ?? '编辑器库采集失败' });
      continue;
    }
    const prep = preparePinCompatiblePackage({ files, schRel: rep.path, designator: rep.designator, harvested: harvest.device });
    if (!prep.ok) {
      failures.push({ designator: rep.designator, stage: 'prepare', reason: prep.reason });
      continue;
    }
    tasks.push({
      designator: rep.designator,
      from: rep.from,
      to: rep.to,
      lcsc,
      schRel: rep.path,
      pkg: prep.pkg,
    });
  }
  const harvestNotes = tasks.map((t) => ({
    designator: t.designator, to: t.to, lcsc: t.lcsc,
    editorDevice: { name: t.pkg.name, symbolUuid: t.pkg.symbolUuid, deviceUuid: t.pkg.deviceUuid },
    clonedSymbol: t.pkg.clonedSymbol,
    footprintReused: t.pkg.footprintReuse ?? null,
  }));
  if (failures.length || tasks.length !== replacements.length) {
    return {
      attempted: true, status: 'failed', applied: false,
      reason: '器件库重绑准备阶段失败，保留记录级元数据改版',
      failures: failures.length ? failures : [{ reason: '部分位号未完成准备' }],
      items: harvestNotes,
    };
  }

  // 快照：重绑期间改写的文件原文，失败时恢复。
  const touched = new Set();
  for (const t of tasks) {
    touched.add(t.schRel);
    for (const rel of files.keys()) if (/\.epcb2$/i.test(rel) && rel.toLowerCase().startsWith('pcb/')) touched.add(rel);
  }
  const snapshots = new Map();
  for (const rel of touched) snapshots.set(rel, readFileSync(join(outputDir, rel), 'utf8'));
  const restore = () => {
    for (const [rel, text] of snapshots) writeFileSync(join(outputDir, rel), text, 'utf8');
  };

  let res;
  try {
    res = applyDeviceRebind(outputDir, files, tasks);
  } catch (err) {
    restore();
    return { attempted: true, status: 'failed', applied: false, reason: `器件库重绑写入异常：${err.message}`, items: harvestNotes };
  }
  if (!res.ok) {
    restore();
    return { attempted: true, status: 'failed', applied: false, reason: '器件库重绑写入失败，已恢复原输出', failures: res.results.filter((x) => !x.ok), items: harvestNotes };
  }

  let reboundFiles;
  let reboundGraph;
  try {
    reboundFiles = loadProject(outputDir);
    reboundGraph = buildGraph(reboundFiles);
  } catch (err) {
    restore();
    return { attempted: true, status: 'failed', applied: false, reason: `重绑后工程无法解析：${err.message}`, items: harvestNotes };
  }

  const rebindCheck = verifyRebind({ originalGraph: baselineGraph, beforeRebindGraph: preRebindGraph, reboundGraph, tasks, reboundFiles });
  const cliValidation = [];
  for (const rel of reboundFiles.keys()) cliValidation.push(validateFile(outputDir, rel, cliBaseline));
  const cliOk = cliValidation.every((x) => x.ok || x.skipped);

  let editorDrc = buildEditorDrcReport({ enabled: false });
  let drcOk = true;
  if (editorCheck) {
    if (offline) {
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: { skipped: true, reason: '离线模式（ERESPIN_OFFLINE=1），未调用编辑器 ERC/DRC' }, after: null });
    } else if (!editorDrcBaseline || editorDrcBaseline.available === false || editorDrcBaseline.ran === false) {
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: editorDrcBaseline ?? { skipped: true, reason: '未获取到基线 DRC' }, after: null });
    } else {
      let afterDrc = collectEditorDrc(outputDir, reboundGraph, { offline });
      if (!afterDrc.ran) {
        // 编辑器偶发启动/超时：重试一次后再判定（离线/无客户端 skipped 不重试）。
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
        afterDrc = collectEditorDrc(outputDir, reboundGraph, { offline });
      }
      editorDrc = buildEditorDrcReport({ enabled: true, baseline: editorDrcBaseline, after: afterDrc, replacements });
    }
    // 离线/无客户端（SKIPPED，passed=null）不阻断；基线或改后调用失败（passed=false）必须阻断重绑。
    drcOk = editorDrc.passed !== false;
  }

  const residualReferenceCheck = checkResidualReferences(baselineGraph, reboundGraph, { replacements });
  const passed = rebindCheck.passed && cliOk && drcOk && residualReferenceCheck.items.length === 0;

  const summarizeItems = () => res.results.map((r, i) => ({
    designator: r.designator,
    to: r.to,
    lcsc: r.lcsc ?? tasks[i]?.lcsc ?? null,
    schRel: r.schRel,
    changedLines: (r.changed ?? []).length,
    addedDocs: [
      ...(r.addedDocs ?? []).map((d) => ({ file: r.schRel, docType: d.docType, uuid: d.uuid, lines: d.lines })),
      ...(r.pcb ?? []).flatMap((p) => (p.addedDocs ?? []).map((d) => ({ file: p.file, docType: d.docType, uuid: d.uuid, lines: d.lines }))),
    ],
    clonedSymbol: harvestNotes[i]?.clonedSymbol ?? null,
    footprintReused: harvestNotes[i]?.footprintReused ?? null,
  }));

  if (!passed) {
    restore();
    const reasons = [];
    if (!rebindCheck.passed) reasons.push(`语义复验未通过：${rebindCheck.violations.slice(0, 3).map((v) => v.message).join('；')}`);
    if (!cliOk) reasons.push('官方 format validate 出现新增错误');
    if (!drcOk) reasons.push('编辑器 ERC/DRC 出现新增违规');
    if (residualReferenceCheck.items.length) reasons.push(`仍残留 ${residualReferenceCheck.items.length} 项旧器件引用`);
    return {
      attempted: true, status: 'failed', applied: false,
      reason: `器件库重绑复验未通过，已恢复为记录级元数据改版：${reasons.join('；')}`,
      reasons,
      items: summarizeItems(),
      verification: { rebind: rebindCheck, cliValidation, editorDrc },
    };
  }

  return {
    attempted: true, status: 'applied', applied: true,
    reason: null,
    items: summarizeItems(),
    written: res.written,
    verification: { rebind: rebindCheck, cliValidation, editorDrc, residualReferenceCheck },
    residualReferenceCheck,
    afterGraph: reboundGraph,
  };
}

