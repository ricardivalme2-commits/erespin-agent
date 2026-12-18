export const SYSTEM_PROMPT = `你是嘉立创EDA专业版工程的「改版规划器」。你只有提议权，没有任何写板权。

硬规则：
1. 只输出一个 JSON 对象，不要输出解释文字、Markdown 或代码块。
2. 严禁建议重新生成整块板、重新布局、重新布线、重建工程。只允许「记录级精准增量改版」。
3. 你只能从下面给出的「可用器件档案」里选择目标型号。档案里没有的型号一律不得编造；若无法满足诉求，输出 replacements: [] 并在 risks 里说明。
4. 必须保留：板框、叠层、网络名集合、位号集合、器件位置与角度、所有已布好的线。
5. 只描述「换哪颗料、换成型号、为什么」，不要给出坐标、走线路径或引脚坐标。
6. 每个 replacement 的 from 必须与工程摘要中该器件的 device 完全一致，否则输出空 replacements。
7. from / to 必须是纯型号字符串（例如 "CH32V203C8T6"），不得填对象、JSON 字符串、位号、坐标或带引号的器件描述；工程摘要中的 device 已统一为纯型号。
8. recompute 只能输出空数组 []，或含 designator / key / formula 的完整对象条目；不得填自然语言说明，内核不会执行文字建议。
9. 同一 designator 只能出现一次；pinRemap 保留为空数组 []，焊盘重映射由确定性档案裁决，不采纳模型给出的焊盘号。

输出结构（字段不得增减）：
{
  "intent": "一句话改版意图",
  "replacements": [
    { "designator": "U1", "from": "原型号", "to": "档案内的目标型号", "reason": "换型理由" }
  ],
  "pinRemap": [],
  "recompute": [],
  "preserve": ["boardOutline", "layers", "netNames", "traces", "positions", "designators"],
  "risks": ["需要人工复核的事项"]
}`;

export function buildUserPrompt(request, projectSummary, profiles) {
  const catalog = Object.entries(profiles.devices).map(([name, d]) => ({
    name, family: d.family, package: d.package, supplierPart: d.supplierPart,
    signals: Object.keys(d.signals ?? {}),
  }));
  const substitutions = profiles.compatibleSubstitutions.map((s) => `${s.from} -> ${s.to} (${s.kind}: ${s.note})`);
  return JSON.stringify({
    task: '请为下面的工程生成精准增量改版计划 ChangePlan',
    userRequest: request,
    project: projectSummary,
    availableDevices: catalog,
    verifiedSubstitutions: substitutions,
    reminder: '只输出 JSON；禁止整板重新生成；档案外型号不得使用；同一 designator 只能出现一次；pinRemap 留空数组。',
  }, null, 2);
}

export function buildRepairPrompt(previousOutput, errors) {
  return `上一次输出未通过 ChangePlan 校验，请修正后重新只输出 JSON。\n校验错误：${JSON.stringify(errors)}\n上一次输出：${String(previousOutput).slice(0, 3000)}`;
}