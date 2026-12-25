import { loadProject } from '../core/records.mjs';
import { buildGraph, semanticDiff } from '../core/graph.mjs';
import { validateFile, checkPadNetMapping } from './verify.mjs';
import { collectEditorDrc, buildEditorDrcReport } from './drc.mjs';

export function retainedChanges(stages = []) {
  return stages.some(s => ['changed','applied','completed'].includes(s.status)
    || (s.passed === true && s.status !== 'no-change' && s.changedFiles?.length > 0));
}

// 后处理可能改变几何，按最终输出重新采集格式和增量 ERC/DRC。
export function checkFinalOutput({ root, cliBaseline, editorDrcBaseline, editorCheck, replacements, previousGraph, lockedDesignators = [] }) {
  const files = loadProject(root);
  const graph = buildGraph(files);
  const diff = previousGraph ? semanticDiff(previousGraph,graph) : null;
  const changed = diff?.changes.filter(c => {
    if (c.kind === 'pad-net-changed') return false; // 按位号与焊盘键另行校验，不用行号判断。
    if (c.kind === 'component-changed' && ['footprint','footprintRef'].includes(c.field)
        && replacements?.some(r=>r.designator===c.designator) && !lockedDesignators.includes(c.designator.toUpperCase())) return false;
    return true;
  }) ?? [];
  const pads = previousGraph ? checkPadNetMapping(previousGraph,graph,{pinRemap:[]}) : null;
  const consistency = { passed: !changed.length && !diff?.addedNets.length && !diff?.removedNets.length && pads?.passed !== false,
    changed, pads, addedNets:diff?.addedNets ?? [], removedNets:diff?.removedNets ?? [] };
  const formats = [...files.keys()].map((rel) => validateFile(root, rel, cliBaseline));
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const after = editorCheck && !offline && editorDrcBaseline?.available !== false && editorDrcBaseline?.ran !== false
    ? collectEditorDrc(root, graph, { offline }) : null;
  const editorDrc = buildEditorDrcReport({ enabled: editorCheck, baseline: editorDrcBaseline ?? { skipped: true }, after, replacements });
  const complete = Boolean(consistency.passed && formats.length && formats.every((x) => x.ok && !x.skipped) && editorDrc.ran && editorDrc.passed === true
    && !editorDrc.unopenedPages?.length && !editorDrc.baselineUnopenedPages?.length && !editorDrc.pendingNetlistSync?.length);
  return { complete, consistency, passed: consistency.passed && formats.every((x) => x.ok || x.skipped) && editorDrc.passed !== false, formats, editorDrc };
}
