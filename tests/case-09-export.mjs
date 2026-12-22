import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { assert, BASELINE, OUT, ROOT } from './harness.mjs';
import { loadProject } from '../src/core/records.mjs';
import { buildGraph } from '../src/core/graph.mjs';
import { loadProfiles } from '../src/core/pinmap.mjs';
import {
  buildMaterialList,
  buildPowerTree,
  isPowerRailName,
  renderMaterialListMarkdown,
  renderPowerTreeMarkdown,
} from '../src/core/export.mjs';

/** 案例 9：电源树/材料清单导出（离线：只读工程记录与离线档案，不调用编辑器/网络）。 */
export default async function run() {
  const checks = [];

  const runCli = (args) => spawnSync(process.execPath, [join(ROOT, 'src/cli.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ERESPIN_OFFLINE: '1' },
  });

  // 1) 基线夹具：材料清单字段、档案登记、替代与链接。
  const profiles = loadProfiles();
  const graph = buildGraph(loadProject(BASELINE));
  const material = buildMaterialList(graph, profiles);
  assert(material.summary.designatorCount === 4, `基线应有 4 个位号，实际 ${material.summary.designatorCount}`);
  assert(material.summary.groupedCount === 4, '基线合并物料条目应为 4');
  assert(material.summary.profileRegisteredCount === 2 && material.summary.unregisteredCount === 2, '基线条目应为 2 已登记 + 2 未登记');
  const byDes = new Map(material.items.map((i) => [i.designator, i]));
  assert(byDes.get('U1').profileRegistered && byDes.get('U1').profileKey === 'CH32V203C8T6', 'U1 应识别为 CH32V203C8T6');
  assert(byDes.get('U1').alternatives.includes('GD32F103C8T6'), 'U1 应列出档案替代关系');
  assert(/C3001172|lcsc/i.test(byDes.get('U1').referenceUrl), 'U1 应带档案 sources 链接');
  assert(byDes.get('U2').profileRegistered && /C82942|lcsc/i.test(byDes.get('U2').referenceUrl), 'U2 应带 ME6211 来源链接');
  assert(byDes.get('R1').profileRegistered === false && /C25804\.html$/i.test(byDes.get('R1').referenceUrl), '未登记电阻应按 C 编号生成立创产品页链接');
  assert(byDes.get('R1').value === '10k' && byDes.get('C1').value === '100nF', 'Value 应原样取自工程记录');
  checks.push('材料清单：按位号合并原理图/PCB 字段，标注档案登记/可替代，手册链接优先取 sources、未登记按 C 编号生成，缺失字段不补齐');

  // 2) 基线夹具：电源树识别 LDO、主控网络与电源轨。
  const tree = buildPowerTree(graph, profiles, material);
  assert(isPowerRailName('3V3') && isPowerRailName('+5V') && isPowerRailName('GND') && isPowerRailName('T_VCC'), '常见电源/地网名应识别为电源轨');
  assert(!isPowerRailName('PA14_SWCLK') && !isPowerRailName('USART1_TX'), '信号网不应被误判为电源轨');
  assert(tree.summary.railCount === 3, `基线应识别 3 个电源/地网，实际 ${tree.summary.railCount}`);
  const rail3v3 = tree.rails.find((r) => r.net === '3V3');
  assert(rail3v3 && rail3v3.parsedVoltage === 3.3, '3V3 应解析为 3.3V');
  assert(rail3v3.devices.some((d) => d.designator === 'U1' && d.pins.some((p) => p.signal === 'VDD')), '3V3 轨应列出 U1 VDD 焊盘');
  assert(tree.regulators.length === 1 && tree.regulators[0].designator === 'U2', '基线应识别到 U2 稳压器');
  const reg = tree.regulators[0];
  assert(reg.inputNet === 'VCC' && reg.outputNet === '3V3', `U2 应为 VCC→3V3，实际 ${reg.inputNet}→${reg.outputNet}`);
  assert(reg.enableNet === 'EN', 'U2 EN 网络应识别为 EN');
  assert(tree.controllers.length === 1 && tree.controllers[0].vddNet === '3V3', '主控 U1 VDD 应接 3V3');
  assert(tree.controllers[0].nrstNet === 'NRST' && tree.controllers[0].boot0Net === 'BOOT0', '主控应识别 NRST/BOOT0 网络');
  assert(tree.warnings.length === 0, '基线无电压越界，警告应为 0');
  assert(tree.rootRails.includes('VCC') && !tree.rootRails.includes('3V3') && !tree.rootRails.includes('GND'), '顶层轨只列未被稳压且非地的电源轨');
  assert(tree.notes.some((n) => n.includes('VCC')) && !tree.notes.some((n) => n.includes('网络 GND')), '只对未知电压的非地轨提示，不提示 GND');
  checks.push('电源树：由 PCB PAD_NET 还原电源轨/焊盘，识别稳压器 VIN→VOUT、主控 VDD/NRST/BOOT0 与顶层轨，GND 不算顶层轨');

  // 3) 电压越界：构造 5V 接在 3.3V 主控 VDD 上应给出警告（不改工程文件，仅替换内存图网络名）。
  const g2 = buildGraph(loadProject(BASELINE));
  const pin = g2.padNets.find((p) => p.net === '3V3' && p.id.includes('0000000000000001'));
  assert(pin, '应存在 U1 的 3V3 焊盘记录');
  pin.net = '5V';
  const tree2 = buildPowerTree(g2, profiles, material);
  assert(tree2.warnings.some((w) => w.includes('U1') && w.includes('5V') && /超出档案供电范围/.test(w)), '5V 接 3.3V 主控应报供电范围越界');
  checks.push('标称值对照警告：5V 轨接在 CH32V203C8T6 VDD 上时提示超出档案供电范围');

  // 4) 渲染 Markdown 关键段落与人工输入清单。
  const matMd = renderMaterialListMarkdown(material);
  const treeMd = renderPowerTreeMarkdown(tree);
  assert(matMd.includes('# 材料清单') && matMd.includes('## 合并物料') && matMd.includes('## 缺失字段') === false, '材料清单 Markdown 应含明细/合并物料，基线无缺失字段不渲染缺失段');
  assert(treeMd.includes('## 稳压器（VIN → VOUT）') && treeMd.includes('负载电流') && treeMd.includes('不替代 SPICE'), '电源树 Markdown 应含稳压器表与人工输入清单');
  checks.push('Markdown 渲染：材料清单/电源树含明细、合并表、警告与“工程记录中无法推导、需人工提供”的固定清单');

  // 5) CLI export：写出四个文件、重复运行内容一致；拒绝写入输入工程目录内。
  const outA = join(OUT, 'tmp', 'case09-export-a');
  const outB = join(OUT, 'tmp', 'case09-export-b');
  mkdirSync(join(OUT, 'tmp'), { recursive: true });
  for (const d of [outA, outB]) if (existsSync(d)) rmSync(d, { recursive: true, force: true });
  const r1 = runCli(['export', 'fixtures/baseline', '--out', outA]);
  assert(r1.status === 0, `export 命令应成功，实际退出码 ${r1.status}：${r1.stderr}`);
  for (const name of ['material-list.json', 'material-list.md', 'power-tree.json', 'power-tree.md']) {
    assert(existsSync(join(outA, name)), `应写出 ${name}`);
  }
  const r2 = runCli(['export', 'fixtures/baseline', '--out', outB]);
  assert(r2.status === 0, '第二次 export 应成功');
  for (const name of ['material-list.json', 'material-list.md', 'power-tree.json', 'power-tree.md']) {
    assert(readFileSync(join(outA, name), 'utf8') === readFileSync(join(outB, name), 'utf8'), `${name} 两次导出应字节一致（无时间戳/随机字段）`);
  }
  const refused = runCli(['export', 'fixtures/baseline', '--out', join(BASELINE, 'export-out')]);
  assert(refused.status !== 0 && /位于输入工程目录内/.test(refused.stderr), '应拒绝把导出目录写在输入工程目录内');
  assert(!existsSync(join(BASELINE, 'export-out')), '拒绝时不应创建输出目录');
  checks.push('CLI export：写出 material-list/power-tree 的 JSON+Markdown 四份文件，重复导出字节一致；拒绝写入输入工程目录内');

  return { name: '案例 9 · 电源树/材料清单导出（离线）', checks };
}
