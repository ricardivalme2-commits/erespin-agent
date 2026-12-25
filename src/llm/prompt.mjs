export const SYSTEM_PROMPT = `你是嘉立创EDA专业版工程的改版规划器。你只输出改版提议，不直接修改工程。

规则：
1. 只输出一个 JSON 对象，不要输出解释文字、Markdown 或代码块。
2. 只允许记录级改版（换型号）。不要建议重新生成整块板、重新布局或重新布线。
3. 目标型号只能从给出的器件档案里选；档案里没有的型号不要写。无法满足诉求时输出 replacements: []，并在 risks 里说明具体原因，逐字保留用户指定的位号和未登记型号。
4. 改版会保留板框、叠层、网络名、位号、器件位置与角度、已布好的线。
5. 只描述换哪颗料、换成什么型号、为什么，不要给坐标、走线路径或引脚号；焊盘号由程序按器件档案计算。
6. 每个 replacement 的 from 必须与工程摘要中该器件的 device 完全一致。
7. from / to 是纯型号字符串（如 "CH32V203C8T6"），不要填对象、JSON 字符串或带引号的描述。
8. 同一 designator 只能出现一次；一次诉求可以更换多颗器件，在 replacements 里给出多条即可。
9. 只使用下列字段；出现其他字段会被判为非法。
10. 目标型号必须与 verifiedSubstitutions 中对应原型号的关系一致；不要给出不在档案中的型号。若换 LDO 等电源器件导致供电轨电压变化，程序会按联合供电轨拒绝不匹配的负载器件。

输出结构：
{
  "intent": "一句话改版意图",
  "replacements": [
    { "designator": "U1", "from": "原型号", "to": "档案内的目标型号", "reason": "换型理由" }
  ],
  "preserve": ["boardOutline", "layers", "netNames", "traces", "positions", "designators"],
  "risks": ["需要人工复核的事项"]
}`;

export function buildUserPrompt(request, projectSummary, profiles) {
  const catalog = Object.entries(profiles.devices).map(([name, d]) => ({
    name, family: d.family, package: d.package, supplierPart: d.supplierPart,
    electrical: d.electrical ?? null,
    signals: Object.keys(d.signals ?? {}),
  }));
  const substitutions = profiles.compatibleSubstitutions.map((s) => `${s.from} -> ${s.to} (${s.kind}: ${s.note})`);
  return JSON.stringify({
    task: '为下面的工程生成改版计划 ChangePlan',
    userRequest: request,
    project: projectSummary,
    availableDevices: catalog,
    verifiedSubstitutions: substitutions,
  }, null, 2);
}

export function buildRepairPrompt(previousOutput, errors) {
  return `上一次输出未通过 ChangePlan 校验，请修正后只输出 JSON。\n校验错误：${JSON.stringify(errors)}\n上一次输出：${String(previousOutput).slice(0, 3000)}`;
}
