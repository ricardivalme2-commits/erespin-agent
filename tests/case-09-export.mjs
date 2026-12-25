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
  assert(['VDDA', 'VDDIO', 'AVCC', 'AVSS', 'VDDA33', 'VREF+'].every((n) => isPowerRailName(n)), 'VDDA/VDDIO/AVCC/AVSS 等常见电源地网名应识别为电源轨');
  assert(!isPowerRailName('PA14_SWCLK') && !isPowerRailName('USART1_TX') && !isPowerRailName('NRST') && !isPowerRailName('BOOT0'), '信号网不应被误判为电源轨');
  assert(tree.summary.railCount === 3, `基线应识别 3 个电源/地网，实际 ${tree.summary.railCount}`);
  assert(tree.summary.unknownVoltageRailCount === 1, `网名电压未知计数应排除地网（仅 VCC 1 个），实际 ${tree.summary.unknownVoltageRailCount}`);
  const rail3v3 = tree.rails.find((r) => r.net === '3V3');
  assert(rail3v3 && rail3v3.parsedVoltage === 3.3 && rail3v3.ground === false, '3V3 应解析为 3.3V 且非地网');
  assert(tree.rails.find((r) => r.net === 'GND')?.ground === true, 'GND 应标记为地网');
  assert(rail3v3.devices.some((d) => d.designator === 'U1' && d.pins.some((p) => p.signal === 'VDD')), '3V3 轨应列出 U1 VDD 焊盘');
  assert(tree.regulators.length === 1 && tree.regulators[0].designator === 'U2', '基线应识别到 U2 稳压器');
  const reg = tree.regulators[0];
  assert(reg.inputNet === 'VCC' && reg.outputNet === '3V3', `U2 应为 VCC→3V3，实际 ${reg.inputNet}→${reg.outputNet}`);
  assert(reg.enableNet === 'EN', 'U2 EN 网络应识别为 EN');
  assert(reg.supplyMinV === 2 && reg.supplyMaxV === 6, `LDO 档案的 inputMinV/inputMaxV 应映射为供电范围 2–6V，实际 ${reg.supplyMinV}–${reg.supplyMaxV}`);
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
  const g3 = buildGraph(loadProject(BASELINE));
  const vin = g3.padNets.find((p) => p.net === 'VCC' && p.id.includes('0000000000000002'));
  assert(vin, '应存在 U2 的 VCC(VIN) 焊盘记录');
  vin.net = '12V';
  const tree3 = buildPowerTree(g3, profiles, material);
  assert(tree3.warnings.some((w) => w.includes('U2') && w.includes('12V') && /2–6V/.test(w)), '12V 接在 ME6211 VIN 上应按 inputMinV/inputMaxV 报供电范围越界');
  checks.push('标称值对照警告：5V 接 3.3V 主控 VDD、12V 接 ME6211 LDO VIN 时均提示超出档案供电/输入范围');

  // 4) 渲染 Markdown 关键段落与人工输入清单。
  const matMd = renderMaterialListMarkdown(material);
  const treeMd = renderPowerTreeMarkdown(tree);
  assert(matMd.includes('# 材料清单') && matMd.includes('## 合并物料') && matMd.includes('## 缺失字段') === false, '材料清单 Markdown 应含明细/合并物料，基线无缺失字段不渲染缺失段');
  assert(treeMd.includes('## 稳压器（VIN → VOUT）') && treeMd.includes('负载电流') && treeMd.includes('不替代 SPICE'), '电源树 Markdown 应含稳压器表与人工输入清单');
  assert(treeMd.includes('| GND | 地（0 V） |') && treeMd.includes('2–6 V'), '电源树 Markdown 应把地网标为地（0 V）并显示 LDO 供电范围 2–6 V');
  const materialPipe = structuredClone(material);
  materialPipe.items[0].value = '3.3V|1A';
  materialPipe.grouped[0].name = 'A|B';
  const matPipeMd = renderMaterialListMarkdown(materialPipe);
  assert(matPipeMd.includes('3.3V\\|1A') && matPipeMd.includes('A\\|B'), 'Markdown 表格单元格中的 | 应转义为 \\|，避免破坏列数');
  checks.push('Markdown 渲染：材料清单/电源树含明细、合并表、警告与人工输入清单；地网标为地（0 V）；表格管道符转义');

  // 4.1) 边界：同一电容多个焊盘接同一网络只计一次；合并物料取首个非空立创编号。
  {
    const synthetic = {
      sourceFiles: ['pcb/Board1.epcb2'],
      components: new Map([
        ['pcb::c1', { domain: 'pcb', path: 'pcb/Board1.epcb2', id: 'c1', designator: 'C1', deviceName: 'CAP', value: '1uF', footprint: 'C0402', manufacturerPart: 'CAP-1U', supplierPart: null, lineNo: 1 }],
        ['pcb::c2', { domain: 'pcb', path: 'pcb/Board1.epcb2', id: 'c2', designator: 'C2', deviceName: 'CAP', value: '1uF', footprint: 'C0402', manufacturerPart: 'CAP-1U', supplierPart: 'C100', lineNo: 2 }],
      ]),
      padNets: [
        { path: 'pcb/Board1.epcb2', id: JSON.stringify(['PAD_NET', 'c1', '1', 'e1']), net: '+5V' },
        { path: 'pcb/Board1.epcb2', id: JSON.stringify(['PAD_NET', 'c1', '2', 'e2']), net: '+5V' },
        { path: 'pcb/Board1.epcb2', id: JSON.stringify(['PAD_NET', 'c2', '1', 'e3']), net: '+5V' },
        { path: 'pcb/Board1.epcb2', id: JSON.stringify(['PAD_NET', 'c1', '3', 'e4']), net: 'GND' },
        { path: 'pcb/Board1.epcb2', id: JSON.stringify(['PAD_NET', 'c2', '2', 'e5']), net: 'GND' },
      ],
    };
    const synMat = buildMaterialList(synthetic, profiles);
    const synTree = buildPowerTree(synthetic, profiles, synMat);
    const rail5 = synTree.rails.find((r) => r.net === '+5V');
    assert(rail5 && rail5.capacitors.count === 2 && rail5.capacitors.totalUf === 2, `同一电容多焊盘同网只应计一次（C1+C2=2µF），实际 count=${rail5?.capacitors.count} total=${rail5?.capacitors.totalUf}`);
    const merged = synMat.grouped.find((g) => g.designators.includes('C1') && g.designators.includes('C2'));
    assert(merged && merged.quantity === 2 && merged.supplierPart === 'C100', `合并物料应取首个非空 supplierPart，实际 ${merged?.supplierPart}`);
    checks.push('边界回归：同一电容多个焊盘接同一网络只计一次容值；合并物料取首个非空 supplierPart');
  }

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
  const missingOut = runCli(['export', 'fixtures/baseline', '--out']);
  assert(missingOut.status !== 0 && /--out 需要指定输出目录/.test(missingOut.stderr || '') && !/TypeError/.test(missingOut.stderr || ''), `--out 缺值时应有明确错误而非抛 TypeError：${(missingOut.stderr || '').slice(0, 160)}`);
  checks.push('CLI export：写出 material-list/power-tree 的 JSON+Markdown 四份文件，重复导出字节一致；拒绝写入输入工程目录内；--out 缺值明确报错');

  return { name: '案例 9 · 电源树/材料清单导出（离线）', checks };
}
