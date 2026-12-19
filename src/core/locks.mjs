import { hash, semanticDiff } from './graph.mjs';

/**
 * 约束锁定：把「改版不许动的东西」全部固化为基线指纹。
 * 这是本工具与「让 AI 重新生成整块板」最本质的区别。
 */
/** 非记录行（空行等）布局指纹：记录行记为 null，其余行记录哈希，用于确认整份文件逐行未变。 */
function layoutHashes(records) {
  const lines = records.lines ?? records.map((r) => r.raw);
  const recLines = new Set(records.map((r) => r.lineNo));
  return lines.map((raw, i) => (recLines.has(i + 1) ? null : hash(raw)));
}

export function buildLocks(files, graph, extra = {}) {
  const lineHashes = {};
  const layout = {};
  for (const [path, file] of files) {
    lineHashes[path] = file.records.map((r) => hash(r.raw));
    layout[path] = layoutHashes(file.records);
  }
  const positions = {};
  for (const c of graph.components.values()) positions[c.key] = [c.x, c.y, c.rotation];
  return {
    version: 1,
    lineHashes,
    layout,
    designators: [...graph.components.values()].map((c) => c.designator).sort(),
    netNames: [...graph.nets].sort(),
    positions,
    outlines: graph.outlines.map((o) => ({ path: o.path, lineNo: o.lineNo, hash: hash(JSON.stringify(o.pathData)) })),
    geometryCount: graph.geometry.length,
    recordCount: graph.recordCount,
    lockedDesignators: extra.lockedDesignators ?? [],
  };
}

/**
 * 复验三条硬规则：
 *  1. 任何字节级改动都必须能在 ECO changeLog 里找到对应授权；
 *  2. 位号集合 / 网络名集合 / 器件位置 / 板框 / 几何记录数必须与基线一致；
 *  3. 未被授权的改动一律判定违规（触发事务回滚）。
 */
export function assertLocks(beforeGraph, afterGraph, locks, afterFiles, changeLog = []) {
  const violations = [];
  const authorizedByLine = new Map();
  for (const c of changeLog) {
    const key = `${c.path}:${c.lineNo}`;
    if (!authorizedByLine.has(key)) authorizedByLine.set(key, []);
    authorizedByLine.get(key).push(c);
  }
  const authorized = new Set(authorizedByLine.keys());
  const changedLines = [];

  for (const path of Object.keys(locks.lineHashes)) {
    if (!afterFiles.has(path)) {
      violations.push({ code: 'FILE_MISSING', message: `基线中的记录流文件 ${path} 在改版结果中缺失` });
    }
  }

  for (const [path, file] of afterFiles) {
    const baseline = locks.lineHashes[path];
    if (!baseline) {
      violations.push({ code: 'NEW_FILE', message: `出现基线中不存在的记录流文件：${path}` });
      continue;
    }
    if (baseline.length !== file.records.length) {
      violations.push({ code: 'LINE_COUNT_CHANGED', message: `${path} 记录行数从 ${baseline.length} 变为 ${file.records.length}，禁止增删记录` });
      continue;
    }
    if (locks.layout?.[path]) {
      const afterLayout = layoutHashes(file.records);
      if (JSON.stringify(afterLayout) !== JSON.stringify(locks.layout[path])) {
        violations.push({ code: 'FILE_LAYOUT_CHANGED', message: `${path} 的非记录行（空行/排版）与基线不一致，禁止改动` });
      }
    }
    file.records.forEach((rec, i) => {
      if (hash(rec.raw) === baseline[i] && !rec.dirty) return;
      const key = `${path}:${rec.lineNo}`;
      changedLines.push(key);
      if (!authorized.has(key)) {
        violations.push({ code: 'UNAUTHORIZED_EDIT', message: `${key} 发生未登记在 ECO 中的改动` });
        return;
      }
      const entries = authorizedByLine.get(key);
      if (!entries || entries.length !== 1) {
        violations.push({ code: 'AMBIGUOUS_ECO_ENTRY', message: `${key} 在 ECO 中登记了 ${entries?.length ?? 0} 条改动，无法唯一对应一次写入` });
        return;
      }
      const entry = entries[0];
      if (entry.kind === 'pcb-pad-remap') {
        if (typeof entry.after !== 'string' || rec.shell.id !== entry.after) {
          violations.push({ code: 'PAYLOAD_MISMATCH', message: `${key} 的焊盘标识实际写入值与 ECO 登记不一致` });
        }
      } else {
        let afterText = null;
        try { afterText = JSON.stringify(entry.after); } catch { /* 留给下面的不一致判定 */ }
        if (afterText === null || JSON.stringify(rec.payload) !== afterText) {
          violations.push({ code: 'PAYLOAD_MISMATCH', message: `${key} 的实际记录内容与 ECO 登记的授权改动不一致（字段级校验失败）` });
        }
      }
    });
  }
  for (const key of authorized) {
    if (!changedLines.includes(key)) {
      violations.push({ code: 'PHANTOM_CHANGE', message: `${key} 在 ECO 中登记了改动，但实际内容未变化` });
    }
  }

  const afterDesignators = [...afterGraph.components.values()].map((c) => c.designator).sort();
  if (JSON.stringify(afterDesignators) !== JSON.stringify(locks.designators)) {
    violations.push({ code: 'DESIGNATOR_SET_CHANGED', message: '位号集合发生变化（禁止增删或重命名器件）' });
  }
  if (JSON.stringify([...afterGraph.nets].sort()) !== JSON.stringify(locks.netNames)) {
    violations.push({ code: 'NET_SET_CHANGED', message: '网络名集合发生变化（保留约束被破坏）' });
  }
  for (const c of afterGraph.components.values()) {
    const base = locks.positions[c.key];
    if (base && JSON.stringify([c.x, c.y, c.rotation]) !== JSON.stringify(base)) {
      violations.push({ code: 'POSITION_CHANGED', message: `${c.designator} 位置/角度被改动，禁止重新布局` });
    }
  }
  const afterOutlines = afterGraph.outlines.map((o) => ({ path: o.path, lineNo: o.lineNo, hash: hash(JSON.stringify(o.pathData)) }));
  if (JSON.stringify(afterOutlines) !== JSON.stringify(locks.outlines)) {
    violations.push({ code: 'BOARD_OUTLINE_CHANGED', message: '板框被改动' });
  }
  if (afterGraph.geometry.length !== locks.geometryCount) {
    violations.push({ code: 'GEOMETRY_COUNT_CHANGED', message: '布线/几何图元数量发生变化，禁止重新布线' });
  }
  for (const d of locks.lockedDesignators) {
    const diff = semanticDiff(beforeGraph, afterGraph).changes.filter((c) => c.designator === d);
    if (diff.length) violations.push({ code: 'LOCKED_COMPONENT_CHANGED', message: `${d} 被用户显式锁定，仍发生 ${diff.length} 项改动` });
  }

  return {
    passed: violations.length === 0,
    violations,
    changedLines,
    authorizedLines: [...authorized],
  };
}