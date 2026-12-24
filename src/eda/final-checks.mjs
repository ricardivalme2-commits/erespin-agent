import { loadProject } from '../core/records.mjs';
import { buildGraph } from '../core/graph.mjs';
import { validateFile } from './verify.mjs';
import { collectEditorDrc, buildEditorDrcReport } from './drc.mjs';

// 后处理可能改变几何，按最终输出重新采集格式和增量 ERC/DRC。
export function checkFinalOutput({ root, cliBaseline, editorDrcBaseline, editorCheck, replacements }) {
  const files = loadProject(root);
  const formats = [...files.keys()].map((rel) => validateFile(root, rel, cliBaseline));
  const offline = process.env.ERESPIN_OFFLINE === '1';
  const after = editorCheck && !offline && editorDrcBaseline?.available !== false && editorDrcBaseline?.ran !== false
    ? collectEditorDrc(root, buildGraph(files), { offline }) : null;
  const editorDrc = buildEditorDrcReport({ enabled: editorCheck, baseline: editorDrcBaseline ?? { skipped: true }, after, replacements });
  const complete = Boolean(formats.length && formats.every((x) => x.ok && !x.skipped) && editorDrc.ran && editorDrc.passed === true
    && !editorDrc.unopenedPages?.length && !editorDrc.baselineUnopenedPages?.length && !editorDrc.pendingNetlistSync?.length);
  return { complete, passed: formats.every((x) => x.ok || x.skipped) && editorDrc.passed !== false, formats, editorDrc };
}
