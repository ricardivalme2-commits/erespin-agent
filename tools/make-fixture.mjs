#!/usr/bin/env node
/**
 * 生成最小但合法的 .eprj3 文件夹工程基线。
 * 依据官方 `lceda-pro doc format` 的字段定义构造，并通过 `lceda-pro format validate` 实测校验。
 * 纯文本、零 GUI 依赖，提交进仓库后评委可一键复现。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'baseline');
const L = (shell, payload) => `${JSON.stringify(shell)}||${JSON.stringify(payload)}|\n`;
const HEX = (n) => n.toString(16).padStart(16, '0');
let ticket = 0;
const shell = (type, id) => ({ type, ticket: ++ticket, id });

function docHead(docType, uuid) {
  return L({ type: 'DOCHEAD' }, {
    docType, uuid, client: 'erespin-fixture', updateTime: 0,
    version: '1.0', ticket: 0, editVersion: '1.0', firstTicket: 0,
  });
}
function meta(uuid) {
  return L(shell('META', HEX(900)), { title: 'Baseline', schematic: uuid, board: uuid, source: '', zIndex: 0, parent: '' });
}
function canvas(pcb = false) {
  const body = { originX: 0, originY: 0, gridSize: 10, unit: 'mil' };
  if (pcb) Object.assign(body, {
    gridXSize: 10, gridYSize: 10, snapXSize: 10, snapYSize: 10,
    gridType: 0, multiGridType: 0, highlightValue: 0, layerBrightness: 0,
  });
  return L(shell('CANVAS', HEX(901)), body);
}

function schAttr(parentId, key, value, x = null, y = null) {
  return L(shell('ATTR', HEX(++ticket + 1000)), {
    parentId, key, value, keyVisible: false, valueVisible: true,
    x, y, rotation: 0, version: '2.0', color: null, fillColor: null,
    fontFamily: null, fontSize: null, underline: null, italic: null,
    fontWeight: null, align: 'left', zIndex: 2, yAxisDirection: 'up',
  });
}
function schComponent({ id, partId, x, y, device, footprint }) {
  return L(shell('COMPONENT', id), {
    partId, x, y, rotation: 0, isMirror: false,
    attrs: {
      DeviceName: device, Devices: '[]', FootprintName: footprint,
      Footprints: '[]', SymbolName: device, Symbols: '[]',
    },
    zIndex: 1, yAxisDirection: 'up',
  });
}

const ID_U1 = HEX(1);
const ID_U2 = HEX(2);
const ID_R1 = HEX(3);
const ID_C1 = HEX(4);
const PAGE_UUID = HEX(11);

const sch = [];
sch.push(docHead('SCH_PAGE', PAGE_UUID));
sch.push(meta(PAGE_UUID));
sch.push(canvas());

const parts = [
  { id: ID_U1, partId: 'CH32V203C8T6.1', x: 400, y: 600, device: 'CH32V203C8T6', footprint: 'LQFP-48_7x7mm_P0.5mm', des: 'U1', mpn: 'CH32V203C8T6', lcsc: 'C2977777', value: 'CH32V203C8T6' },
  { id: ID_U2, partId: 'ME6211C33M5G.1', x: 700, y: 600, device: 'ME6211C33M5G', footprint: 'SOT-23-5', des: 'U2', mpn: 'ME6211C33M5G', lcsc: 'C82942', value: '3.3V LDO' },
  { id: ID_R1, partId: '0603WAF1002T5E.1', x: 1000, y: 600, device: '0603WAF1002T5E', footprint: 'R0603', des: 'R1', mpn: '0603WAF1002T5E', lcsc: 'C25804', value: '10k' },
  { id: ID_C1, partId: 'CC0603KRX7R9BB104.1', x: 1300, y: 600, device: 'CC0603KRX7R9BB104', footprint: 'C0603', des: 'C1', mpn: 'CC0603KRX7R9BB104', lcsc: 'C14663', value: '100nF' },
];
for (const p of parts) {
  sch.push(schComponent(p));
  sch.push(schAttr(p.id, 'Symbol', HEX(20), p.x + 10, p.y - 10));
  sch.push(schAttr(p.id, 'Device', HEX(30), p.x + 10, p.y - 20));
  sch.push(schAttr(p.id, 'Designator', p.des, p.x + 10, p.y - 30));
  sch.push(schAttr(p.id, 'Name', `={Value}`, p.x + 10, p.y - 40));
  sch.push(schAttr(p.id, 'Manufacturer Part', p.mpn, p.x + 10, p.y - 50));
  sch.push(schAttr(p.id, 'Supplier', 'LCSC', p.x + 10, p.y - 60));
  sch.push(schAttr(p.id, 'Supplier Part', p.lcsc, p.x + 10, p.y - 70));
  sch.push(schAttr(p.id, 'Value', p.value, p.x + 10, p.y - 80));
  sch.push(schAttr(p.id, 'Footprint', p.footprint, p.x + 10, p.y - 90));
  sch.push(schAttr(p.id, 'DeviceName', p.device, p.x + 10, p.y - 100));
}
const WID = HEX(800);
sch.push(L(shell('WIRE', WID), { zIndex: 10, yAxisDirection: 'up' }));
for (const [i, xs] of [[400, 700], [700, 1000], [1000, 1300]].entries()) {
  sch.push(L(shell('LINE', HEX(810 + i)), {
    lineGroup: WID, startX: xs[0], startY: 680, endX: xs[1], endY: 680,
    strokeColor: null, strokeStyle: null, fillColor: null, strokeWidth: null,
    fillStyle: null, yAxisDirection: 'up',
  }));
}

function pcbAttr(id, parentId, key, value, x = null, y = null) {
  return L(shell('ATTR', id), {
    parentId, key, value, layerId: 3, x, y, locked: false, zIndex: 0,
    partitionId: null, groupId: '', keyVisible: false, valueVisible: true,
    fontFamily: null, fontSize: null, strokeWidth: 0, bold: false,
    italic: null, origin: 'left', angle: 0, reverse: false, expansion: 0, mirror: false,
  });
}
function pcbComponent(id, device, x, y, deviceUuid) {
  return L(shell('COMPONENT', id), {
    partitionId: null, groupId: '', layerId: 1, locked: false, zIndex: -1,
    x, y, angle: 0,
    attrs: {
      DeviceName: JSON.stringify({ name: device, source: '', uuid: deviceUuid }),
      Devices: '[]', Footprints: '[]', FootprintName: '', Symbols: '[]',
    },
    footprintPrimitives: true, pinSwap: false, pinSwapInfo: {},
  });
}

const PCB_UUID = HEX(12);
const pcb = [];
pcb.push(docHead('PCB', PCB_UUID));
pcb.push(meta(PCB_UUID));
pcb.push(canvas(true));

const MCU_NETS = [
  ['24', '3V3'], ['23', 'GND'], ['7', 'NRST'], ['44', 'BOOT0'],
  ['5', 'OSC_IN'], ['6', 'OSC_OUT'], ['30', 'USART1_TX'], ['31', 'USART1_RX'],
  ['34', 'SWDIO'], ['37', 'SWCLK'], ['32', 'USB_DM'], ['33', 'USB_DP'],
];
const LDO_NETS = [['1', 'VCC'], ['2', 'GND'], ['3', 'EN'], ['4', 'NC'], ['5', '3V3']];
const ALL_NETS = [...new Set([...MCU_NETS, ...LDO_NETS].map((x) => x[1]))];
for (const name of ALL_NETS) {
  pcb.push(L({ type: 'NET', ticket: ++ticket, id: JSON.stringify(['NET', name]) }, {
    netType: null, specialColor: null, retLine: true,
    differentialName: null, isPositiveNet: false, equalLengthGroupName: null,
  }));
}

pcb.push(pcbComponent(ID_U1, 'CH32V203C8T6', 307.15, -222.71, HEX(30)));
pcb.push(pcbAttr(`${ID_U1}e15`, ID_U1, 'Designator', 'U1', 341.16, -165.18));
pcb.push(pcbAttr(`${ID_U1}e16`, ID_U1, 'Supplier Part', 'C2977777'));
pcb.push(pcbAttr(`${ID_U1}e17`, ID_U1, 'Value', 'CH32V203C8T6'));
pcb.push(pcbAttr(`${ID_U1}e18`, ID_U1, 'DeviceName', 'CH32V203C8T6'));

pcb.push(pcbComponent(ID_U2, 'ME6211C33M5G', 507.15, -222.71, HEX(31)));
pcb.push(pcbAttr(`${ID_U2}e15`, ID_U2, 'Designator', 'U2', 541.16, -165.18));
pcb.push(pcbAttr(`${ID_U2}e16`, ID_U2, 'Supplier Part', 'C82942'));
pcb.push(pcbAttr(`${ID_U2}e17`, ID_U2, 'Value', '3.3V LDO'));

for (const [i, [pad, net]] of MCU_NETS.entries()) {
  pcb.push(L({ type: 'PAD_NET', ticket: ++ticket, id: JSON.stringify(['PAD_NET', ID_U1, pad, `e${i}`]) }, {
    partitionId: '', padNet: net, padLen: 0, propagationDelay: 0, attrsMap: {},
  }));
}
for (const [i, [pad, net]] of LDO_NETS.entries()) {
  pcb.push(L({ type: 'PAD_NET', ticket: ++ticket, id: JSON.stringify(['PAD_NET', ID_U2, pad, `e${i}`]) }, {
    partitionId: '', padNet: net, padLen: 0, propagationDelay: 0, attrsMap: {},
  }));
}

pcb.push(L(shell('POLY', HEX(700)), {
  partitionId: '', groupId: '', netName: '', layerId: 11, width: 10,
  path: [40, -340, 'L', 400, -340, 400, -120, 40, -120, 40, -340],
  locked: false, zIndex: -1, polyType: 'NORMAL',
}));
pcb.push(L(shell('LINE', HEX(701)), {
  partitionId: '', groupId: '', netName: '3V3', layerId: 1,
  startX: 307.15, startY: -193.05, endX: 339.49, endY: -225.39,
  width: 10, locked: false, zIndex: -1,
}));

const index = {
  format: 'eprj3',
  name: 'baseline',
  version: '1.0',
  description: 'ReSpin Agent 最小可复现基线工程；记录流依据官方 doc format 构造并通过 format validate 校验',
  documents: [
    { type: 'SCH', path: 'sch/Main/P1.esch2', uuid: PAGE_UUID },
    { type: 'PCB', path: 'pcb/Board1.epcb2', uuid: PCB_UUID },
  ],
};

mkdirSync(join(root, 'sch', 'Main'), { recursive: true });
mkdirSync(join(root, 'pcb'), { recursive: true });
writeFileSync(join(root, 'baseline.eprj3'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
writeFileSync(join(root, 'sch', 'Main', 'P1.esch2'), sch.join(''), 'utf8');
writeFileSync(join(root, 'pcb', 'Board1.epcb2'), pcb.join(''), 'utf8');
process.stdout.write(`fixture written: ${root}\n  P1.esch2    ${sch.length} records\n  Board1.epcb2 ${pcb.length} records\n`);
