import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { assert, BASELINE, OUT } from './harness.mjs';
import {
  parseRecordStream, serializeRecordStream, markDirty, documentsOf, loadProject,
} from '../src/core/records.mjs';
import { buildGraph } from '../src/core/graph.mjs';
import { preparePinCompatiblePackage, applyDeviceRebind, verifyRebind } from '../src/core/rebind.mjs';
import { buildEditorDrcReport, collectEditorDrc } from '../src/eda/drc.mjs';
import { checkBom } from '../src/eda/verify.mjs';

const rec = (shell, payload) => `${JSON.stringify(shell)}||${JSON.stringify(payload)}|`;

/** 记录流层：同一行拼接多条记录、CRLF、多字节字符，解析/写回必须只动被授权的那一行。 */
function checkRecordStream() {
  const checks = [];
  const concatLine = `{"type":"ATTR"}||{"parentId":"c1","key":"Name","value":"旧值"}|{"type":"PART","id":"X.1"}||{"title":"X.1"}|`;
  const text = [
    rec({ type: 'DOCHEAD' }, { docType: 'SCH_PAGE', uuid: 'page1' }),
    concatLine,
    rec({ type: 'COMPONENT', id: 'c2' }, { partId: 'Y.1', x: 10, y: 20 }),
    '',
  ].join('\r\n');

  const records = parseRecordStream(text, 'synthetic.esch2');
  assert(records.length === 4, `第 2 行含 2 条拼接记录，总共应有 4 条，实际 ${records.length}`);
  const onLine2 = records.filter((r) => r.lineNo === 2);
  assert(onLine2.length === 2 && onLine2.every((r) => r.countOnLine === 2), '拼接行的两条记录都应带 countOnLine=2');
  assert(onLine2[0].raw === onLine2[0].segment && onLine2[0].raw + onLine2[1].segment === concatLine, '拼接行各记录片段应按原字节还原');
  assert(serializeRecordStream(records) === text, '未改动时序列化必须与原文逐字节一致（含 CRLF、空行与拼接行）');
  checks.push('同一行拼接两条记录可解析；未改动时整份记录流逐字节还原（含 CRLF 与空行）');

  let threw = false;
  try { markDirty({ records }, 2, { value: '新值' }, '测试按行定位拼接行'); } catch { threw = true; }
  assert(threw, '拼接行包含多条记录，按行定位修改应拒绝而不是误改');

  const file = { records };
  const target = records.find((r) => r.lineNo === 3);
  markDirty(file, 3, { partId: 'Z.1' }, '测试只改单条记录行');
  const out = serializeRecordStream(records);
  const outLines = out.split('\r\n');
  assert(outLines[1] === concatLine, '拼接行未授权时必须保持原字节');
  assert(outLines[0] === text.split('\r\n')[0] && outLines[3] === '' && out.indexOf('\n') === text.indexOf('\n'), '其它行与行尾必须保持原样');
  assert(outLines[2] === `${JSON.stringify({ type: 'COMPONENT', id: 'c2' })}||${JSON.stringify({ partId: 'Z.1', x: 10, y: 20 })}|`, '被授权行才重新序列化');
  assert(target.payload.partId === 'Z.1', '改动应落在目标记录上');
  checks.push('按行定位修改：拼接行拒绝按行改；改写单条记录行时其余行字节不变');

  // 真实工程（github-history-3d）出现过：文件最后一个非空记录行漏写结尾 "|"，且文件为 CRLF。
  const lastOpen = `${rec({ type: 'DOCHEAD' }, { docType: 'SCH_PAGE', uuid: 'page1' })}\r\n{"type":"ATTR","id":"a9"}||{"parentId":"c1","key":"Value","value":"1"}\r\n`;
  const tailRecords = parseRecordStream(lastOpen, 'tail-open.esch2');
  assert(tailRecords.length === 2, `末尾记录漏结尾符仍应可解析：${tailRecords.length}`);
  assert(serializeRecordStream(tailRecords, { trailingNewline: true }) === lastOpen, '末尾记录漏结尾符时未改动必须逐字节还原');
  checks.push('末尾非空记录行漏写结尾 "|"（CRLF）可解析且未改动时逐字节还原');
  return checks;
}

/** 图构建：没有 Designator 的 COMPONENT 不计入器件；DeviceName 可能内嵌 JSON。 */
function checkGraph() {
  const uuidDev = '0123456789abcdef0123456789abcdef';
  const sch = [
    // 真实工程里有些器件只存 Device UUID，型号由同文件嵌入的 DEVICE 文档标题决定。
    rec({ type: 'DOCHEAD' }, { docType: 'DEVICE', uuid: uuidDev }),
    rec({ type: 'META' }, { title: 'LDO-UUID-ONLY', attributes: {} }),
    rec({ type: 'DOCHEAD' }, { docType: 'SCH_PAGE', uuid: 'p1' }),
    rec({ type: 'COMPONENT', id: 'c1' }, { partId: 'MCU.1', x: 1, y: 2, rotation: 0, attrs: { DeviceName: 'MCU-A' } }),
    rec({ type: 'ATTR', id: 'a1' }, { parentId: 'c1', key: 'Designator', value: 'U1' }),
    rec({ type: 'ATTR', id: 'a2' }, { parentId: 'c1', key: 'Manufacturer Part', value: 'MCU-A' }),
    rec({ type: 'COMPONENT', id: 'frame1' }, { partId: 'FRAME.1', x: 0, y: 0 }),
    rec({ type: 'ATTR', id: 'a3' }, { parentId: 'frame1', key: 'Name', value: '图框' }),
    rec({ type: 'COMPONENT', id: 'c2' }, { partId: 'OLDMCU.1', x: 3, y: 4, rotation: 0, attrs: {} }),
    rec({ type: 'ATTR', id: 'a7' }, { parentId: 'c2', key: 'Designator', value: 'U2' }),
    rec({ type: 'ATTR', id: 'a8' }, { parentId: 'c2', key: 'Device', value: uuidDev }),
  ].join('\n');
  const pcb = [
    rec({ type: 'DOCHEAD' }, { docType: 'PCB', uuid: 'b1' }),
    rec({ type: 'COMPONENT', id: 'pc1' }, { x: 5, y: 6, angle: 90, attrs: { DeviceName: JSON.stringify({ name: 'MCU-A', source: '', uuid: 'dev1' }), FootprintName: JSON.stringify({ name: 'FP-A', source: '', uuid: 'fp1' }) } }),
    rec({ type: 'ATTR', id: 'a4' }, { parentId: 'pc1', key: 'Designator', value: 'U1' }),
    rec({ type: 'ATTR', id: 'a5' }, { parentId: 'pc1', key: 'Device', value: 'dev1' }),
    rec({ type: 'ATTR', id: 'a6' }, { parentId: 'pc1', key: 'Footprint', value: 'fp1' }),
  ].join('\n');
  const files = new Map([
    ['sch/Main/P1.esch2', { text: sch, records: parseRecordStream(sch, 'P1.esch2') }],
    ['pcb/PCB1.epcb2', { text: pcb, records: parseRecordStream(pcb, 'PCB1.epcb2') }],
  ]);
  const graph = buildGraph(files);
  assert(graph.components.size === 3, `无 Designator 的图框不应计入器件，实际器件数 ${graph.components.size}`);
  const schU1 = [...graph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
  const pcbU1 = [...graph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'pcb');
  const schU2 = [...graph.components.values()].find((c) => c.designator === 'U2' && c.domain === 'sch');
  assert(schU1?.deviceName === 'MCU-A' && schU1.partId === 'MCU.1', '原理图器件应从载荷 attrs.DeviceName 取型号');
  assert(schU2?.deviceName === 'LDO-UUID-ONLY', `只存 Device UUID 的器件应按同文件 DEVICE 文档标题还原型号，实际 ${schU2?.deviceName}`);
  assert(pcbU1?.deviceName.startsWith('{"name":"MCU-A"') && pcbU1.rotation === 90, 'PCB 器件应保留 JSON 形态的 DeviceName，并识别 angle 为角度');
  assert(pcbU1?.footprint === 'FP-A' && pcbU1?.footprintRef === 'fp1', `载荷 FootprintName JSON 应展示名称并另存引用 UUID：${pcbU1?.footprint} / ${pcbU1?.footprintRef}`);
  return ['无 Designator 的 COMPONENT（图框等）不计入器件；原理图/PCB 的 DeviceName 两种形态都能识别；只存 Device UUID 时按嵌入 DEVICE 文档标题还原型号；FootprintName JSON 展示名与引用 UUID 分开保留'];
}

const SCH = 'sch/Main/P1.esch2';
const PCB = 'pcb/PCB1.epcb2';

/** 合成最小工程：旧器件 OLDMCU（符号 sym0001、器件 dev0001、封装 fp0001），用于重绑逻辑闭环。 */
function buildMiniProject(dir) {
  const schLines = [
    rec({ type: 'DOCHEAD' }, { docType: 'SCH_PAGE', uuid: 'page1' }),
    rec({ type: 'COMPONENT', id: 'c-u1' }, { partId: 'OLDMCU.1', x: 100, y: 200, rotation: 0, attrs: { DeviceName: 'OLDMCU', SymbolName: JSON.stringify({ name: 'OLDMCU', source: '', uuid: 'sym0001' }) } }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Designator', value: 'U1' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Symbol', value: 'sym0001' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Device', value: 'dev0001' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Manufacturer Part', value: 'OLDMCU' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Supplier Part', value: 'C0001' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Value', value: 'OLDMCU' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Footprint', value: 'OLDFP' }),
    rec({ type: 'ATTR' }, { parentId: 'c-u1', key: 'Legacy Attr', value: '旧器件独有参数' }),
    rec({ type: 'COMPONENT', id: 'c-r1' }, { partId: 'RES.1', x: 300, y: 200, rotation: 0, attrs: { DeviceName: 'RES' } }),
    rec({ type: 'ATTR' }, { parentId: 'c-r1', key: 'Designator', value: 'R1' }),
    rec({ type: 'ATTR' }, { parentId: 'c-r1', key: 'Value', value: '10k' }),
    // 旧符号文档：引脚与图形用 BLOB/LINE 占位，只需覆盖重绑改写到的记录类型
    rec({ type: 'DOCHEAD' }, { docType: 'SYMBOL', uuid: 'sym0001' }),
    rec({ type: 'META' }, { title: 'OLDMCU', attributes: {} }),
    rec({ type: 'PART', id: 'OLDMCU.1' }, { title: 'OLDMCU.1' }),
    rec({ type: 'ATTR', id: 's-a1' }, { partId: 'OLDMCU.1', key: 'Symbol', value: 'OLDMCU' }),
    rec({ type: 'PIN', id: 'e1' }, { partId: 'OLDMCU.1' }),
    rec({ type: 'WIRE' }, { points: [[0, 0], [10, 0]] }),
    // 旧器件文档
    rec({ type: 'DOCHEAD' }, { docType: 'DEVICE', uuid: 'dev0001' }),
    rec({ type: 'META' }, { title: 'OLDMCU', attributes: { 'Manufacturer Part': 'OLDMCU', 'Supplier Part': 'C0001', Symbol: 'sym0001', Device: 'dev0001', Footprint: 'fp0001' } }),
  ];
  const pcbLines = [
    rec({ type: 'DOCHEAD' }, { docType: 'PCB', uuid: 'pcb1' }),
    rec({ type: 'COMPONENT', id: 'pc-u1' }, { x: 10, y: 20, angle: 0, attrs: { DeviceName: JSON.stringify({ name: 'OLDMCU', source: '', uuid: 'dev0001' }) } }),
    rec({ type: 'ATTR' }, { parentId: 'pc-u1', key: 'Designator', value: 'U1' }),
    rec({ type: 'ATTR' }, { parentId: 'pc-u1', key: 'Device', value: 'dev0001' }),
    rec({ type: 'ATTR' }, { parentId: 'pc-u1', key: 'Footprint', value: 'fp0001' }),
    rec({ type: 'PAD_NET', id: '["PAD_NET","pc-u1","1",""]' }, { padNet: 'VCC' }),
    rec({ type: 'PAD_NET', id: '["PAD_NET","pc-u1","2",""]' }, { padNet: 'GND' }),
    rec({ type: 'DOCHEAD' }, { docType: 'FOOTPRINT', uuid: 'fp0001' }),
    rec({ type: 'META' }, { title: 'OLDFP', tags: ['OLDFP'], source: 'oldlibdoc|boardfp', attributes: {} }),
    rec({ type: 'PAD', id: 'fp-pad-1' }, { number: '1' }),
  ];
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'sch/Main'), { recursive: true });
  mkdirSync(join(dir, 'pcb'), { recursive: true });
  writeFileSync(join(dir, SCH), `${schLines.join('\n')}\n`, 'utf8');
  writeFileSync(join(dir, PCB), `${pcbLines.join('\n')}\n`, 'utf8');
}

/** 模拟编辑器采集结果：只带 DEVICE 文档行和器件属性；SYMBOL 图形由旧符号克隆得到。 */
function harvestedDevice() {
  const deviceUuid = 'newdev0001';
  return {
    ok: true,
    name: 'NEWMCU',
    libraryUuid: 'lib1',
    uuid: 'newdev0001',
    lcsc: 'C9999',
    symbolUuid: 'harvested-symbol-not-used',
    deviceUuid,
    symbolTitle: 'NEWMCU',
    symbolLines: [],
    deviceLines: [
      rec({ type: 'DOCHEAD' }, { docType: 'DEVICE', uuid: 'placeholder' }),
      rec({ type: 'META' }, {
        title: 'NEWMCU',
        attributes: {
          Symbol: 'placeholder', SymbolName: '{}', Device: 'placeholder',
          Footprint: 'placeholder', FootprintName: JSON.stringify({ name: 'OLDFP', uuid: 'h-fp', source: '' }),
          'Manufacturer Part': 'NEWMCU', 'Supplier Part': 'C9999', Value: 'NEWMCU', Description: '合成测试器件',
        },
      }),
    ],
    deviceAttributes: {
      'Manufacturer Part': 'NEWMCU',
      'Supplier Part': 'C9999',
      Value: 'NEWMCU',
      Description: '合成测试器件',
      SymbolName: JSON.stringify({ name: 'NEWMCU', uuid: 'h-sym', source: '' }),
      FootprintName: JSON.stringify({ name: 'OLDFP', uuid: 'h-fp', source: '' }),
    },
    partId: 'NEWMCU.1',
    probeDesignator: 'ZREBIND1',
  };
}

/** 器件库重绑：构造兼容包、写入、语义复验；并验证非目标改动会被复验抓到。 */
function checkRebind() {
  const dir = join(OUT, 'case06-rebind');
  buildMiniProject(dir);
  const files = loadProject(dir);
  const originalGraph = buildGraph(files);
  const prep = preparePinCompatiblePackage({ files, schRel: SCH, designator: 'U1', harvested: harvestedDevice() });
  assert(prep.ok, `兼容包构造失败：${prep.reason}`);
  const pkg = prep.pkg;
  assert(pkg.partId === 'NEWMCU.1' && pkg.clonedSymbol.from === 'sym0001' && pkg.clonedSymbol.fromPartId === 'OLDMCU.1', '应克隆旧符号并生成 NEWMCU.1 partId');
  assert(pkg.symbolLines.length === 6 && pkg.symbolLines[0].includes(`"uuid":"${pkg.symbolUuid}"`), '克隆符号必须换新文档 UUID');
  assert(pkg.symbolLines[1].includes('"title":"NEWMCU"') && pkg.symbolLines[2].includes('"id":"NEWMCU.1"') && pkg.symbolLines[2].includes('"title":"NEWMCU.1"'), '克隆符号的 META 标题与 PART id 必须同步为目标器件');
  assert(pkg.symbolLines[5] === rec({ type: 'WIRE' }, { points: [[0, 0], [10, 0]] }), '符号图形记录（WIRE 等）必须原样保留');
  assert(pkg.footprintReuse === 'OLDFP' && pkg.footprintSource === 'existing' && pkg.deviceAttributes.Footprint === 'fp0001', '工程内已有同封装文档时应复用其 UUID');

  // 工程内没有目标同名封装时，应嵌入编辑器采集到的目标 FOOTPRINT 文档，而不是沿用旧封装文档
  const embedded = preparePinCompatiblePackage({
    files, schRel: SCH, designator: 'U1',
    harvested: {
      ...harvestedDevice(),
      footprintDoc: {
        uuid: 'newfp0001',
        title: 'NEWFP',
        lines: [
          rec({ type: 'DOCHEAD' }, { docType: 'FOOTPRINT', uuid: 'placeholder' }),
          rec({ type: 'META' }, { title: 'NEWFP', attributes: {} }),
          rec({ type: 'PAD', id: 'fp-new-1' }, { number: '1' }),
        ],
      },
    },
  });
  assert(embedded.ok && embedded.pkg.footprintSource === 'embedded' && embedded.pkg.footprintUuid === 'newfp0001', `应嵌入采集到的目标封装文档：${embedded.reason ?? JSON.stringify(embedded.pkg && { u: embedded.pkg.footprintUuid, s: embedded.pkg.footprintSource })}`);
  assert(embedded.pkg.footprintLines.length === 3 && embedded.pkg.footprintLines[0].includes('"uuid":"newfp0001"'), '嵌入的封装文档 DOCHEAD UUID 应与引用一致');
  assert(embedded.pkg.deviceAttributes.Footprint === 'newfp0001' && JSON.parse(embedded.pkg.deviceAttributes.FootprintName).name === 'NEWFP', 'DEVICE 的 Footprint/FootprintName 应指向新封装文档');

  const task = { designator: 'U1', from: 'OLDMCU', to: 'NEWMCU', lcsc: 'C9999', schRel: SCH, pkg };
  const applied = applyDeviceRebind(dir, files, [task]);
  assert(applied.ok && applied.written.includes(SCH) && applied.written.includes(PCB), `重绑写入失败：${JSON.stringify(applied.results)}`);
  const reboundFiles = loadProject(dir);
  const reboundGraph = buildGraph(reboundFiles);
  const check = verifyRebind({ originalGraph, beforeRebindGraph: originalGraph, reboundGraph, tasks: [task], reboundFiles });
  assert(check.passed, `语义复验应通过：${JSON.stringify(check.violations)}`);
  assert(check.designatorChecks.length === 1 && check.designatorChecks[0].ok, '目标位号引用核验应通过');
  const u1 = [...reboundGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
  const pcbU1 = [...reboundGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'pcb');
  assert(u1.partId === 'NEWMCU.1' && u1.symbol === pkg.symbolUuid && u1.device === pkg.deviceUuid && u1.manufacturerPart === 'NEWMCU' && u1.supplierPart === 'C9999', `原理图器件未切换引用：${JSON.stringify(u1)}`);
  assert(u1.deviceName === 'NEWMCU', `载荷 attrs.DeviceName 应同步：${u1.deviceName}`);
  assert(pcbU1.deviceName === JSON.stringify({ name: 'NEWMCU', source: '', uuid: pkg.deviceUuid }) && pcbU1.device === pkg.deviceUuid, `PCB 器件未切换引用：${JSON.stringify(pcbU1)}`);
  const u1Payload = [...reboundFiles.get(SCH).records].find((r) => r.shell.type === 'COMPONENT' && r.shell.id === 'c-u1').payload;
  const symNameJson = JSON.parse(u1Payload.attrs.SymbolName);
  assert(symNameJson.name === 'NEWMCU' && symNameJson.uuid === pkg.symbolUuid, `载荷 SymbolName JSON 应随重绑切换：${JSON.stringify(symNameJson)}`);
  for (const rel of [SCH, PCB]) {
    const types = documentsOf(reboundFiles.get(rel).records, rel).map((d) => d.docType);
    assert(types.includes('SYMBOL') && types.includes('DEVICE'), `${rel} 应包含新增的 SYMBOL 与 DEVICE 文档：${types.join(',')}`);
  }
  const docTypes = reboundGraph.documents.map((d) => d.docType);
  assert(docTypes.filter((t) => t === 'SYMBOL').length === 3 && docTypes.filter((t) => t === 'DEVICE').length === 3, `原工程 1 符号 + 1 器件，两个文件各克隆 1 套后应为 3 + 3：${docTypes.join(',')}`);
  // 旧器件独有属性应整条删除（不留 null 值），否则编辑器 DRC 会报 Netlist Error/Import Changes
  const u1AttrKeys = [...reboundFiles.get(SCH).records]
    .filter((r) => r.shell.type === 'ATTR' && r.payload.parentId === 'c-u1')
    .map((r) => r.payload.key);
  assert(!u1AttrKeys.includes('Legacy Attr'), `旧器件独有属性应删除：${u1AttrKeys.join(',')}`);
  // 板上封装文档只同步 META（title/tags/source 指向原理图封装文档），几何与焊盘不动
  // 板上封装文档：同名复用（existing）情形下原理图直接引用该文档，无需改 META
  const pcbFpDoc = documentsOf(reboundFiles.get(PCB).records, PCB).find((d) => d.docType === 'FOOTPRINT' && d.uuid === 'fp0001');
  const pcbFpMeta = pcbFpDoc.records.find((r) => r.shell.type === 'META').payload;
  assert(pcbFpMeta.title === 'OLDFP', `同名复用情形板上封装标题不变：${pcbFpMeta.title}`);

  // 嵌入目标封装文档的情形：原理图与 PCB 都要带这份 FOOTPRINT；板上封装 META 跟随目标封装名/库文档
  const dir2 = join(OUT, 'case06-rebind-embedded');
  buildMiniProject(dir2);
  const files2 = loadProject(dir2);
  const graph2 = buildGraph(files2);
  const task2 = { designator: 'U1', from: 'OLDMCU', to: 'NEWMCU', lcsc: 'C9999', schRel: SCH, pkg: embedded.pkg };
  const applied2 = applyDeviceRebind(dir2, files2, [task2]);
  assert(applied2.ok, `嵌入封装重绑写入失败：${JSON.stringify(applied2.results)}`);
  const rebound2 = loadProject(dir2);
  const graph2b = buildGraph(rebound2);
  for (const rel of [SCH, PCB]) {
    const fpDoc = documentsOf(rebound2.get(rel).records, rel).find((d) => d.docType === 'FOOTPRINT' && d.uuid === 'newfp0001');
    assert(Boolean(fpDoc), `${rel} 应嵌入目标 FOOTPRINT 文档 newfp0001`);
  }
  const boardFp2 = documentsOf(rebound2.get(PCB).records, PCB).find((d) => d.docType === 'FOOTPRINT' && d.uuid === 'fp0001');
  const boardMeta2 = boardFp2.records.find((r) => r.shell.type === 'META').payload;
  assert(boardMeta2.title === 'NEWFP' && JSON.stringify(boardMeta2.tags) === JSON.stringify(['NEWFP']) && boardMeta2.source === 'newfp0001|boardfp',
    `板上封装 META 应跟随目标封装名与来源：${JSON.stringify(boardMeta2)}`);
  const check2 = verifyRebind({ originalGraph: graph2, beforeRebindGraph: graph2, reboundGraph: graph2b, tasks: [task2], reboundFiles: rebound2 });
  assert(check2.passed, `嵌入封装重绑语义复验应通过：${JSON.stringify(check2.violations)}`);
  const pcbU1b = [...graph2b.components.values()].find((c) => c.designator === 'U1' && c.domain === 'pcb');
  assert(pcbU1b.footprintRef === 'fp0001', `PCB 实例仍应指向原板载封装文档（几何不变）：${JSON.stringify({ footprint: pcbU1b.footprint, footprintRef: pcbU1b.footprintRef })}`);
  // 非目标器件不得变化
  const r1Before = [...originalGraph.components.values()].find((c) => c.designator === 'R1');
  const r1After = [...reboundGraph.components.values()].find((c) => c.designator === 'R1');
  const stripLineRefs = ({ lineNo, attrLineNos, ...rest }) => rest;
  assert(JSON.stringify(stripLineRefs(r1Before)) === JSON.stringify(stripLineRefs(r1After)), '非目标器件 R1 不应被改动');

  // 负例：把 R1 的 Value 改掉，复验必须报非目标改动
  const r1Attr = [...reboundFiles.get(SCH).records].find((r) => r.shell.type === 'ATTR' && r.payload.parentId === 'c-r1' && r.payload.key === 'Value');
  r1Attr.payload.value = '22k';
  r1Attr.dirty = true;
  const tamperedText2 = serializeRecordStream(reboundFiles.get(SCH).records, { trailingNewline: true });
  writeFileSync(join(dir, SCH), tamperedText2, 'utf8');
  const tamperedGraph = buildGraph(loadProject(dir));
  const bad = verifyRebind({ originalGraph, beforeRebindGraph: originalGraph, reboundGraph: tamperedGraph, tasks: [task], reboundFiles });
  assert(!bad.passed && bad.violations.some((v) => v.code === 'UNEXPECTED_CHANGE' && v.message.includes('R1')), `非目标器件改动必须被复验抓到：${JSON.stringify(bad.violations)}`);
  assert(bad.changedComponents >= 1, '应统计到非目标语义改动');

  // 回归：同一原理图/PCB 文件里同时换两颗器件，两个任务的改动都必须落盘（不能被后一个任务覆盖）
  {
    const dir3 = join(OUT, 'case06-rebind-multi');
    buildMiniProject(dir3);
    const schLines = readFileSync(join(dir3, SCH), 'utf8').split('\n');
    const firstSymbol = schLines.findIndex((l) => l.includes('"docType":"SYMBOL"'));
    assert(firstSymbol > 0, '合成工程应包含 SYMBOL 文档');
    schLines.splice(firstSymbol, 0,
      rec({ type: 'COMPONENT', id: 'c-u2' }, { partId: 'OLDMCU.1', x: 500, y: 200, rotation: 0, attrs: { DeviceName: 'OLDMCU', SymbolName: JSON.stringify({ name: 'OLDMCU', source: '', uuid: 'sym0001' }) } }),
      rec({ type: 'ATTR' }, { parentId: 'c-u2', key: 'Designator', value: 'U2' }),
      rec({ type: 'ATTR' }, { parentId: 'c-u2', key: 'Symbol', value: 'sym0001' }),
      rec({ type: 'ATTR' }, { parentId: 'c-u2', key: 'Device', value: 'dev0001' }),
      rec({ type: 'ATTR' }, { parentId: 'c-u2', key: 'Manufacturer Part', value: 'OLDMCU' }),
      rec({ type: 'ATTR' }, { parentId: 'c-u2', key: 'Supplier Part', value: 'C0001' }),
    );
    writeFileSync(join(dir3, SCH), schLines.join('\n'), 'utf8');
    const pcbLines = readFileSync(join(dir3, PCB), 'utf8').split('\n');
    const firstFpDoc = pcbLines.findIndex((l) => l.includes('"docType":"FOOTPRINT"'));
    assert(firstFpDoc > 0, '合成工程应包含 FOOTPRINT 文档');
    pcbLines.splice(firstFpDoc, 0,
      rec({ type: 'COMPONENT', id: 'pc-u2' }, { x: 50, y: 20, angle: 0, attrs: { DeviceName: JSON.stringify({ name: 'OLDMCU', source: '', uuid: 'dev0001' }) } }),
      rec({ type: 'ATTR' }, { parentId: 'pc-u2', key: 'Designator', value: 'U2' }),
      rec({ type: 'ATTR' }, { parentId: 'pc-u2', key: 'Device', value: 'dev0001' }),
      rec({ type: 'ATTR' }, { parentId: 'pc-u2', key: 'Footprint', value: 'fp0001' }),
    );
    writeFileSync(join(dir3, PCB), pcbLines.join('\n'), 'utf8');

    const files3 = loadProject(dir3);
    const graph3 = buildGraph(files3);
    const prepA = preparePinCompatiblePackage({ files: files3, schRel: SCH, designator: 'U1', harvested: harvestedDevice() });
    const baseHarvest = harvestedDevice();
    const prepB = preparePinCompatiblePackage({
      files: files3, schRel: SCH, designator: 'U2',
      harvested: {
        ...baseHarvest, name: 'NEWMCU2', uuid: 'newdev0002', deviceUuid: 'newdev0002',
        deviceAttributes: { ...baseHarvest.deviceAttributes, 'Manufacturer Part': 'NEWMCU2', 'Supplier Part': 'C9998', Value: 'NEWMCU2' },
      },
    });
    assert(prepA.ok && prepB.ok, `两颗器件的兼容包都应构造成功：${prepA.reason ?? ''} ${prepB.reason ?? ''}`);
    const tasks3 = [
      { designator: 'U1', from: 'OLDMCU', to: 'NEWMCU', lcsc: 'C9999', schRel: SCH, pkg: prepA.pkg },
      { designator: 'U2', from: 'OLDMCU', to: 'NEWMCU2', lcsc: 'C9998', schRel: SCH, pkg: prepB.pkg },
    ];
    const applied3 = applyDeviceRebind(dir3, files3, tasks3);
    assert(applied3.ok && applied3.written.includes(SCH) && applied3.written.includes(PCB), `同文件多器件重绑应成功写回：${JSON.stringify(applied3.results)}`);
    const rebound3 = loadProject(dir3);
    const graph3b = buildGraph(rebound3);
    const u1b3 = [...graph3b.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
    const u2b3 = [...graph3b.components.values()].find((c) => c.designator === 'U2' && c.domain === 'sch');
    assert(u1b3?.partId === 'NEWMCU.1' && u2b3?.partId === 'NEWMCU2.1', `同一原理图里两颗器件的 partId 都应切换，实际 U1=${u1b3?.partId} U2=${u2b3?.partId}`);
    const pcbU1b3 = [...graph3b.components.values()].find((c) => c.designator === 'U1' && c.domain === 'pcb');
    const pcbU2b3 = [...graph3b.components.values()].find((c) => c.designator === 'U2' && c.domain === 'pcb');
    assert(pcbU1b3?.device === 'newdev0001' && pcbU2b3?.device === 'newdev0002', `同一 PCB 里两颗器件的 Device 引用都应切换，实际 U1=${pcbU1b3?.device} U2=${pcbU2b3?.device}`);
    const check3 = verifyRebind({ originalGraph: graph3, beforeRebindGraph: graph3, reboundGraph: graph3b, tasks: tasks3, reboundFiles: rebound3 });
    assert(check3.passed, `同文件多器件重绑语义复验应通过：${JSON.stringify(check3.violations)}`);
  }

  // 回归：带焊盘重映射（记录级阶段已改 PAD_NET）的换型，重绑复验应对比「重绑前图」而不是改版前基线图，不能误报 PAD_NET_CHANGED
  {
    const dir4 = join(OUT, 'case06-rebind-padremap');
    buildMiniProject(dir4);
    const baseFiles = loadProject(dir4);
    const baseGraph = buildGraph(baseFiles);
    const prep = preparePinCompatiblePackage({ files: baseFiles, schRel: SCH, designator: 'U1', harvested: harvestedDevice() });
    assert(prep.ok, `兼容包构造失败：${prep.reason}`);
    // 模拟记录级阶段已经做过焊盘重映射：把 U1 的焊盘 1 从 VCC 改到 GND2（重绑前图 = 已重映射状态）
    const pcbFile = baseFiles.get(PCB);
    const padRec = pcbFile.records.find((r) => r.shell.type === 'PAD_NET' && JSON.parse(r.shell.id)[1] === 'pc-u1' && JSON.parse(r.shell.id)[2] === '1');
    padRec.payload = { ...padRec.payload, padNet: 'VCC_NEW' };
    padRec.dirty = true;
    writeFileSync(join(dir4, PCB), serializeRecordStream(pcbFile.records, { trailingNewline: true }), 'utf8');
    const preRebindFiles = loadProject(dir4);
    const preRebindGraph = buildGraph(preRebindFiles);
    const task4 = { designator: 'U1', from: 'OLDMCU', to: 'NEWMCU', lcsc: 'C9999', schRel: SCH, pkg: prep.pkg };
    const applied4 = applyDeviceRebind(dir4, preRebindFiles, [task4]);
    assert(applied4.ok, `重绑写入失败：${JSON.stringify(applied4.results)}`);
    const rebound4 = loadProject(dir4);
    const reboundGraph4 = buildGraph(rebound4);
    const check4 = verifyRebind({ originalGraph: baseGraph, beforeRebindGraph: preRebindGraph, reboundGraph: reboundGraph4, tasks: [task4], reboundFiles: rebound4 });
    assert(check4.passed, `带焊盘重映射的换型在重绑复验时不得误报 PAD_NET_CHANGED：${JSON.stringify(check4.violations)}`);
    // 负例：重绑若真的改动了焊盘-网络映射，仍必须被抓住
    const padRec2 = rebound4.get(PCB).records.find((r) => r.shell.type === 'PAD_NET' && JSON.parse(r.shell.id)[1] === 'pc-u1' && JSON.parse(r.shell.id)[2] === '2');
    padRec2.payload = { ...padRec2.payload, padNet: 'HACKED' };
    padRec2.dirty = true;
    writeFileSync(join(dir4, PCB), serializeRecordStream(rebound4.get(PCB).records, { trailingNewline: true }), 'utf8');
    const tampered4 = buildGraph(loadProject(dir4));
    const bad4 = verifyRebind({ originalGraph: baseGraph, beforeRebindGraph: preRebindGraph, reboundGraph: tampered4, tasks: [task4], reboundFiles: rebound4 });
    assert(!bad4.passed && bad4.violations.some((v) => v.code === 'PAD_NET_CHANGED'), `重绑改动焊盘-网络映射必须被复验抓到：${JSON.stringify(bad4.violations)}`);
  }

  return [
    '兼容包：克隆旧符号图形（WIRE 原样保留）并更换 DOCHEAD UUID / META 标题 / PART id；工程内无同封装文档时嵌入目标 FOOTPRINT 文档',
    '重绑写入：原理图 partId、Symbol/Device/Footprint 引用与载荷 DeviceName 切换，旧器件独有属性整条删除（不留 null）；PCB DeviceName(JSON)/Device 切换且保持原封装几何，只把板上封装 META（title/tags/source）指向原理图新嵌入的目标 FOOTPRINT 文档；原理图/PCB 均插入 SYMBOL/DEVICE/FOOTPRINT 目标文档',
    '语义复验：通过时无误报；人为改动非目标器件 R1 的 Value 会被抓为非目标改动',
    '回归：同一原理图/PCB 文件里换两颗器件，两个任务的改动都落盘且语义复验通过（不再被后一个任务覆盖）',
    '回归：记录级阶段做过焊盘重映射时重绑复验仍通过（对比重绑前图）；重绑真的改了焊盘-网络映射仍报 PAD_NET_CHANGED',
  ];
}

/** DRC 报告语义：失败/超时必须判失败（不能当跳过），新增错误阻断，新增警告不阻断。 */
function checkDrcSemantics() {
  const warnA = { domain: 'sch', type: 'warn', rule: 'ATTRMATCHCODE', signature: 'warn-a' };
  const errA = { domain: 'pcb', type: 'Netlist Error', rule: 'Import Changes', signature: 'err-a' };
  const failed = buildEditorDrcReport({
    enabled: true,
    baseline: { items: [warnA], invokeErrors: [] },
    after: { ran: false, skipped: false, error: 'invoke timed out' },
  });
  assert(failed.ran === false && failed.passed === false && failed.skipped === false && /timed out/.test(failed.reason), `编辑器调用失败/超时必须判复验失败，不能当作跳过：${JSON.stringify(failed)}`);
  const offline = buildEditorDrcReport({ enabled: true, baseline: { skipped: true, reason: '离线模式' }, after: null });
  assert(offline.skipped === true && offline.passed === null, `离线模式应记为 SKIPPED 且不计为通过：${JSON.stringify(offline)}`);
  const warnOnly = buildEditorDrcReport({ enabled: true, baseline: { items: [warnA], invokeErrors: [] }, after: { ran: true, items: [warnA, { ...warnA, signature: 'warn-b' }] } });
  assert(warnOnly.ran === true && warnOnly.passed === true && warnOnly.newViolationCount === 0 && warnOnly.newWarningCount === 1, `新增警告不应阻断：${JSON.stringify(warnOnly)}`);
  const errAdded = buildEditorDrcReport({ enabled: true, baseline: { items: [warnA], invokeErrors: [] }, after: { ran: true, items: [warnA, errA] } });
  assert(errAdded.passed === false && errAdded.newViolationCount === 1, `新增错误必须阻断：${JSON.stringify(errAdded)}`);
  const deferredNetlist = buildEditorDrcReport({ enabled: true, baseline: { items: [warnA], invokeErrors: [] }, after: { ran: true, items: [warnA, errA] }, allowPendingNetlistSync: true });
  assert(deferredNetlist.passed && deferredNetlist.newViolationCount === 0 && deferredNetlist.pendingNetlistSyncCount === 1 && deferredNetlist.pendingNetlistSync[0].rule === 'Import Changes',
    `启用重绑时，新增的 Netlist Error/Import Changes 应记为待重绑复验项而不阻断元数据阶段：${JSON.stringify(deferredNetlist)}`);
  const baseOther = { domain: 'sch', type: 'warn', rule: 'ONENETNAME', signature: 'sch|warn|ONENETNAME|xyz:$1N2' };
  const baseTouched = { domain: 'sch', type: 'warn', rule: 'ATTRMATCHCODE', signature: 'sch|warn|ATTRMATCHCODE|abc:U1($1I2)' };
  const classified = buildEditorDrcReport({
    enabled: true,
    baseline: { items: [baseOther, baseTouched], invokeErrors: [] },
    after: { ran: true, items: [baseOther, baseTouched, { ...warnA, signature: 'warn-b' }] },
    replacements: [{ designator: 'U1' }, { designator: 'U10' }],
  });
  assert(classified.passed && classified.inherited.itemCount === 2 && classified.inherited.byType['sch:warn/ONENETNAME'] === 1, `存量基线应原样分类而非算作新增：${JSON.stringify(classified.inherited)}`);
  assert(classified.baselineTouchedCount === 1 && classified.baselineTouched[0].designator === 'U1' && classified.baselineTouched[0].resolved === false, `应按位号边界识别相关基线项（U10 不应命中 U1）：${JSON.stringify(classified.baselineTouched)}`);
  const resolvedCls = buildEditorDrcReport({
    enabled: true,
    baseline: { items: [baseOther, baseTouched], invokeErrors: [] },
    after: { ran: true, items: [baseOther] },
    replacements: [{ designator: 'U1' }],
  });
  assert(resolvedCls.passed && resolvedCls.resolvedCount === 1 && resolvedCls.inherited.itemCount === 1 && resolvedCls.baselineTouched[0].resolved === true, '重绑消除相关基线项时应计入 resolved 并标记基线项已消除');
  const gap = { page: 'sch/A.esch2', error: 'openDocument returned undefined' };
  const pageGap = buildEditorDrcReport({ enabled: true, baseline: { items: [warnA], invokeErrors: [gap] }, after: { ran: true, items: [warnA], invokeErrors: [gap] } });
  assert(pageGap.passed && pageGap.unopenedPages.length === 1 && pageGap.invokeErrors.length === 0 && pageGap.baseline.itemCount === 1, `基线与改后都打不开的页面应列为存量覆盖缺口，不能算新增阻断也不计入 DRC 项：${JSON.stringify(pageGap)}`);
  const newGap = buildEditorDrcReport({ enabled: true, baseline: { items: [warnA], invokeErrors: [] }, after: { ran: true, items: [warnA], invokeErrors: [gap] } });
  assert(!newGap.passed && newGap.invokeErrors.length === 1, '改版后新增打不开的页面必须判失败');
  const baseFailed = buildEditorDrcReport({ enabled: true, baseline: { ran: false, skipped: false, error: 'open timed out' }, after: null });
  assert(baseFailed.ran === false && baseFailed.skipped === false && baseFailed.passed === false && /open timed out/.test(baseFailed.reason), `基线编辑器 DRC 调用失败必须判复验失败，不能当作跳过：${JSON.stringify(baseFailed)}`);

  // 回归：collectEditorDrc 只在「真的没有可用 EDA CLI」时才返回 skipped；CLI 存在但打开失败/异常必须返回 ran:false（失败），不得伪装成跳过。
  const savedCli = process.env.LCEDA_CLI;
  try {
    process.env.LCEDA_CLI = '__erespin_missing_eda_cli__';
    const skipped = collectEditorDrc(BASELINE, buildGraph(loadProject(BASELINE)), { offline: false });
    assert(skipped.available === false && skipped.skipped === true && skipped.ran !== false, `没有可用 EDA CLI 时才应记为不可用（SKIPPED）：${JSON.stringify(skipped)}`);
    process.env.LCEDA_CLI = process.execPath; // 存在但不是 EDA CLI：命令无 JSON 信封，属于调用失败
    const failed = collectEditorDrc(BASELINE, buildGraph(loadProject(BASELINE)), { offline: false });
    assert(failed.available === true && failed.skipped === false && failed.ran === false && /编辑器打开工程失败/.test(failed.error ?? ''), `CLI 存在但打开失败必须判 ran:false 失败而不是 SKIPPED：${JSON.stringify(failed)}`);
  } finally {
    if (savedCli === undefined) delete process.env.LCEDA_CLI; else process.env.LCEDA_CLI = savedCli;
  }
  return ['编辑器 DRC 报告语义：调用超时判失败（非跳过）、离线记 SKIPPED 不计为通过、新增警告不阻断、新增错误阻断；存量基线按类型分类、按位号边界标注相关基线项及是否消除；单页打不开单列未打开页面（存量缺口不阻断、新增失败）；基线调用失败同样判失败',
    'collectEditorDrc 分类：没有可用 EDA CLI → SKIPPED；CLI 存在但打开失败 → ran:false 调用失败（不得当作跳过放行）'];
}

/** BOM 校验：多块 PCB 逐块核对；无名称字段可写的实例在启用重绑时标 pendingRebind。 */
function checkBomSemantics() {
  const mk = (key, domain, path, id) => ({
    key, designator: 'U1', domain, path, id,
    deviceName: 'OLD', deviceNameWritable: false,
    manufacturerPart: null, supplierPart: null, value: null,
  });
  const before = { components: new Map([
    ['sch/U1/c1', mk('sch/U1/c1', 'sch', 'sch/A.esch2', 'c1')],
    ['pcb/A/U1/p1', mk('pcb/A/U1/p1', 'pcb', 'pcb/A.epcb2', 'p1')],
    ['pcb/B/U1/p2', mk('pcb/B/U1/p2', 'pcb', 'pcb/B.epcb2', 'p2')],
  ]) };
  const after = { components: new Map([
    ['sch/U1/c1', { ...before.components.get('sch/U1/c1') }],
    ['pcb/A/U1/p1', { ...before.components.get('pcb/A/U1/p1') }],
    ['pcb/B/U1/p2', { ...before.components.get('pcb/B/U1/p2'), deviceName: JSON.stringify({ name: 'NEW', source: '', uuid: 'dev2' }) }],
  ]) };
  const adj = { replacements: [{ designator: 'U1', from: 'OLD', to: 'NEW', target: { manufacturerPart: 'NEW', supplierPart: 'C2', value: '3.3V' } }] };
  const strict = checkBom(after, adj, before);
  assert(!strict.passed && strict.items[0].sch.ok === false, '无名称字段可写的实例在未启用重绑时必须判 BOM 失败');
  const pending = checkBom(after, adj, before, { allowPendingRebind: true });
  const item = pending.items[0];
  assert(pending.passed && pending.pendingRebind && item.sch.pendingRebind
    && item.pcb.items.length === 2 && item.pcb.items[0].pendingRebind && !item.pcb.items[1].pendingRebind,
  `多 PCB 逐块核对：无名称字段的板标 pendingRebind，载荷 DeviceName 已更新的板直接通过：${JSON.stringify(item)}`);
  const writable = (g) => ({ components: new Map([...g.components].map(([k, c]) => [k, { ...c, deviceNameWritable: true }])) });
  const stale = checkBom(writable(after), adj, writable(before), { allowPendingRebind: true });
  assert(!stale.passed && !stale.items[0].sch.ok && stale.items[0].pcb.items.filter((x) => !x.ok).length === 1,
    '有名称字段却仍是旧名的实例不能走 pendingRebind，应判 BOM 失败');
  return ['BOM 多块 PCB 逐块核对：无名称字段可写的实例在启用重绑时标 pendingRebind（已有载荷名称更新的板直接通过），有名称字段却未更新的板判失败'];
}

export default async function run() {
  const checks = [
    ...checkRecordStream(),
    ...checkGraph(),
    ...checkRebind(),
    ...checkDrcSemantics(),
    ...checkBomSemantics(),
  ];
  return { name: '案例 6 · 真实工程记录格式与器件库重绑（离线）', checks };
}
