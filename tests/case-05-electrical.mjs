import { join } from 'node:path';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { assert, BASELINE, SCENARIOS, OUT, hashDir, sameDir } from './harness.mjs';
import { runReSpin } from '../src/agent.mjs';
import { adjudicate, loadProfiles, parseCapacitanceUf, capacitanceOnNet } from '../src/core/pinmap.mjs';
import { loadProject } from '../src/core/records.mjs';
import { buildGraph, displayDevice } from '../src/core/graph.mjs';

function planOf(replacements, intent) {
  return { intent, replacements, preserve: [], risks: [] };
}

export default async function run() {
  const checks = [];
  const before = hashDir(BASELINE);

  // 1. CKS32F103C8T6：第 4 个可选 MCU 目标，LCSC 编号来自档案
  const cks = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case05-cks32'),
    request: '把主控 U1 换成 CKS32F103C8T6',
    planFile: join(SCENARIOS, 'plan-cks32-swap.json'),
  });
  assert(cks.passed, `CKS32F103C8T6 换型应通过：${JSON.stringify(cks.reasons)}`);
  const cksElec = cks.report.adjudication.electricalChecks;
  assert(cksElec.some((c) => c.designator === 'U1' && c.kind === 'supply-rail' && c.passed === true && c.railV === 3.3),
    `应依据板载 3V3 网络核验供电范围，实际 ${JSON.stringify(cksElec)}`);
  assert(cksElec.some((c) => c.kind === 'cpu-core' && /RISC-V/.test(c.detail) && /ARM Cortex-M3/.test(c.detail)), '内核架构不同应提示固件需重新移植编译');
  assert(cksElec.some((c) => c.kind === 'max-frequency' && c.reduced === true && c.fromMHz === 144 && c.toMHz === 72), '最大主频下降应提示');
  assert(cksElec.some((c) => c.kind === 'memory' && c.passed === null && /RAM/.test(c.detail)), 'Flash 可比、RAM 缺失时应部分核验并如实记未校验');
  const cksGraph = buildGraph(loadProject(join(OUT, 'case05-cks32')));
  const u1 = [...cksGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
  assert(u1?.deviceName === 'CKS32F103C8T6' && u1?.supplierPart === 'C556576', `U1 型号/料号未联动：${u1?.deviceName} / ${u1?.supplierPart}`);
  checks.push('CKS32F103C8T6 换型通过：供电 3.3V 在 2.0–3.6V 内，料号联动为 C556576');

  // 2. LDO 降本替代 LP5907：输出电压一致，电流能力下降须显式提示
  const ldo = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case05-ldo-lp5907'),
    request: '把 LDO U2 换成 LP5907MFX-3.3/NOPB',
    planFile: join(SCENARIOS, 'plan-ldo-lp5907.json'),
  });
  assert(ldo.passed, `LP5907 换 LDO 应通过：${JSON.stringify(ldo.reasons)}`);
  const u2 = [...buildGraph(loadProject(join(OUT, 'case05-ldo-lp5907'))).components.values()]
    .find((c) => c.designator === 'U2' && c.domain === 'sch');
  assert(u2?.deviceName === 'LP5907MFX-3.3/NOPB' && u2?.supplierPart === 'C80670', `U2 型号/料号未联动：${u2?.deviceName} / ${u2?.supplierPart}`);
  const ldoElec = ldo.report.adjudication.electricalChecks;
  assert(ldoElec.some((c) => c.kind === 'output-voltage' && c.passed === true), '应核验 LDO 输出电压 3.3V 与 3V3 网络一致');
  assert(ldoElec.some((c) => c.kind === 'output-current' && c.derated === true), '0.5A → 0.25A 降额应记录在电气检查中');
  assert(ldo.warnings.some((w) => w.includes('最大输出电流')), `电流降额应给出提示：${JSON.stringify(ldo.warnings)}`);
  assert(ldoElec.some((c) => c.kind === 'input-range' && c.narrowed === true && c.fromRange?.[1] === 6 && c.toRange?.[1] === 5.5), '输入范围收窄应记录');
  assert(ldoElec.some((c) => c.kind === 'quiescent-current' && c.passed === true && c.fromA === 0.00006 && c.toA === 0.000012), '静态电流应做标称值比较');
  assert(ldoElec.some((c) => c.kind === 'psrr' && c.passed === true), 'PSRR 应做标称值比较');
  assert(ldoElec.some((c) => c.kind === 'output-noise' && c.passed === true), '输出噪声应做标称值比较');
  assert(ldoElec.some((c) => c.kind === 'dropout-compare' && c.passed === null), '源器件档案缺压差时应如实记「未校验」而非通过');
  assert(ldoElec.some((c) => c.kind === 'dropout-headroom' && c.passed === null && /VCC/.test(c.detail)), 'VIN 网络（VCC）无法解析电压时应如实记「未校验」');
  assert(ldoElec.some((c) => c.kind === 'enable-behavior' && /输出放电/.test(c.detail)), '目标新增 EN 下拉/输出放电标注应提示确认');
  assert(ldoElec.some((c) => c.kind === 'output-cap' && c.net === '3V3' && c.requiredUf === 1), '应统计 VOUT 网络上的 PCB 电容并与目标要求比较');
  assert(ldoElec.some((c) => c.kind === 'temperature-range' && c.narrowed === true), '工作温度范围收窄应记录');
  checks.push('LDO 换型通过：输出电压 3.3V 一致；输出电流 0.5A → 0.25A 降额与压差/静态/PSRR/噪声/温度/EN 放电/输出电容逐项核验，缺项如实记未校验');

  // 2b. 电气辅助解析：容值文本与 VOUT 网络电容统计（夹具无电容 → 0µF，仅设计提示不阻断）
  assert(parseCapacitanceUf('100nF') === 0.1 && parseCapacitanceUf('0.1uF') === 0.1 && parseCapacitanceUf('104') === 0.1, '容值解析应支持 nF/uF/EIA 三位标法');
  assert(parseCapacitanceUf('4.7µF') === 4.7 && parseCapacitanceUf('1u') === 1 && parseCapacitanceUf('10pF') === 1e-5 && parseCapacitanceUf('abc') === null, '容值解析应识别常见单位与非法文本');
  const baseGraphForCap = buildGraph(loadProject(BASELINE));
  const cap = capacitanceOnNet(baseGraphForCap, 'U2', '5');
  assert(cap.net === '3V3' && cap.totalUf === 0 && cap.caps.length === 0, `夹具 3V3 网络无电容应统计为 0µF：${JSON.stringify(cap)}`);
  checks.push('容值解析（nF/uF/µF/pF/EIA）与 VOUT 网络电容统计可用；夹具无电容时输出电容检查记为不满足设计提示但不阻断');

  assert(parseCapacitanceUf('1mF') === 1000 && parseCapacitanceUf('1F') === 1e6, '毫法/法单位换算');
  const profiles = loadProfiles();
  function judge(vin, vout, to = 'LP5907MFX-3.3/NOPB') {
    const g = structuredClone(baseGraphForCap);
    for (const p of g.padNets) {
      if (p.net === 'VCC') p.net = vin;
      else if (p.net === '3V3') p.net = vout;
    }
    return adjudicate(planOf([{ designator:'U2', from:'ME6211C33M5G', to }], '换 U2'),g,profiles);
  }
  for (const [vin, pass] of [['5V',true],['5V5',true],['5V8',false],['5.51V',false],['1V8',false],['3V4',false],['VCC',true]]) {
    const r = judge(vin,'3V3');
    assert(r.accepted === pass, `VIN ${vin} 范围或压差判定错误`);
  }
  assert(judge('5V','VOUT_A').electricalChecks.some(x=>x.kind==='output-voltage' && x.passed===null), '未知 VOUT 不判定匹配');
  assert(judge('5V','3V3','TLV75533PDBVR').accepted && !judge('5V8','3V3','TLV75533PDBVR').accepted,'TLV75533 范围边界');
  const withCap = structuredClone(baseGraphForCap);
  const path = 'pcb/Board1.epcb2';
  for (const [id,libraryValue,other] of [['C7','10uF','GND'],['C8','100nF','GND'],['C9','100uF','VIN']]) {
    withCap.components.set(id,{id,path,domain:'pcb',designator:id,libraryValue});
    for (const [n,net] of ['3V3',other].entries()) withCap.padNets.push({path,net,id:JSON.stringify(['PAD_NET',id,String(n)])});
  }
  assert(capacitanceOnNet(withCap,'U2','5','2').totalUf===10.1, '对地电容按库值回填，排除跨轨电容');
  withCap.components.get('C8').value='unknown';
  const partial=capacitanceOnNet(withCap,'U2','5','2');
  assert(partial.totalUf===null && partial.knownUf===10 && partial.unknown[0]==='C8','未知值与零分离');
  checks.push('VIN 上下限、压差、未知网名、对地容值、分单位与 TLV75533PDBVR 档案回归');

  // 3. 同一计划更换 U1 与 U2：联合电源轨约束下均通过
  const both = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case05-both'),
    request: '同时更换 U1 与 U2',
    planFile: join(SCENARIOS, 'plan-both-swap.json'),
  });
  assert(both.passed, `多器件同时换型应通过：${JSON.stringify(both.reasons)}`);
  const bothGraph = buildGraph(loadProject(join(OUT, 'case05-both')));
  const bU1 = [...bothGraph.components.values()].find((c) => c.designator === 'U1' && c.domain === 'sch');
  const bU2 = [...bothGraph.components.values()].find((c) => c.designator === 'U2' && c.domain === 'sch');
  assert(displayDevice(bU1?.deviceName) === 'APM32F103C8T6' && bU1?.supplierPart === 'C393540', `U1 未写入 APM32F103C8T6：${bU1?.deviceName}`);
  assert(displayDevice(bU2?.deviceName) === 'AP2112K-3.3TRG1' && bU2?.supplierPart === 'C51118', `U2 未写入 AP2112K-3.3TRG1：${bU2?.deviceName}`);
  const bothElec = both.report.adjudication.electricalChecks;
  assert(bothElec.filter((c) => c.kind === 'supply-rail' && c.passed === true).length === 1
    && bothElec.some((c) => c.kind === 'output-voltage' && c.passed === true),
  `联合电气检查应同时覆盖 U1 供电轨与 U2 输出：${JSON.stringify(bothElec)}`);
  checks.push('多器件联合改版通过：U1→APM32F103C8T6、U2→AP2112K-3.3TRG1，同一计划内两处替换均落地');

  // 4. 低压器件被电气约束拒绝：3V3 网络超出 1.8–2.5V
  mkdirSync(OUT, { recursive: true });
  const baseProfiles = loadProfiles();

  const lowProfiles = structuredClone(baseProfiles);
  lowProfiles.devices.DEMO_1V8_MCU = {
    ...structuredClone(baseProfiles.devices.STM32F103C8T6),
    manufacturerPart: 'DEMO_1V8_MCU',
    supplierPart: 'C0000001',
    value: 'DEMO_1V8_MCU',
    electrical: { supplyMinV: 1.8, supplyMaxV: 2.5 },
  };
  lowProfiles.compatibleSubstitutions.push({ from: 'CH32V203C8T6', to: 'DEMO_1V8_MCU', kind: 'pin-to-pin', note: '合成测试器件：仅用于验证供电电压约束' });
  const lowProfilePath = join(OUT, 'case05-profiles-lowvoltage.json');
  const lowPlanPath = join(OUT, 'case05-plan-lowvoltage.json');
  writeFileSync(lowProfilePath, JSON.stringify(lowProfiles, null, 2), 'utf8');
  writeFileSync(lowPlanPath, JSON.stringify(planOf([
    { designator: 'U1', from: 'CH32V203C8T6', to: 'DEMO_1V8_MCU', reason: '测试低压器件' },
  ], '把 U1 换成低压合成器件'), null, 2), 'utf8');
  const lowOut = join(OUT, 'case05-lowvoltage');
  const low = await runReSpin({
    projectDir: BASELINE,
    outDir: lowOut,
    request: '把 U1 换成 DEMO_1V8_MCU',
    planFile: lowPlanPath,
    profilesPath: lowProfilePath,
  });
  assert(!low.passed && low.stage === 'adjudicate', `供电压不符的计划应在裁决层被拒，实际 stage=${low.stage}`);
  assert(low.reasons.some((r) => r.includes('供电范围') && r.includes('3.3V')), `拒绝理由应指出 3.3V 超出范围：${JSON.stringify(low.reasons)}`);
  assert(!existsSync(lowOut), '被电气约束拒绝后不得产生输出工程');
  checks.push('供电压约束拦截：3.3V 网络超出合成器件 1.8–2.5V，整单拒绝且零写入');

  // 5. 输出电压不一致的 LDO 被拒：3.3V 板载轨不允许换成 1.8V LDO
  const ldoProfiles = structuredClone(baseProfiles);
  ldoProfiles.devices.DEMO_1V8_LDO = {
    ...structuredClone(baseProfiles.devices.ME6211C33M5G),
    manufacturerPart: 'DEMO_1V8_LDO',
    supplierPart: 'C0000002',
    value: '1.8V LDO',
    electrical: { inputMinV: 2.0, inputMaxV: 6.0, outputVoltageV: 1.8, outputCurrentA: 0.5 },
  };
  ldoProfiles.compatibleSubstitutions.push({ from: 'ME6211C33M5G', to: 'DEMO_1V8_LDO', kind: 'pin-to-pin', note: '合成测试器件：仅用于验证输出电压约束' });
  const ldoProfilePath = join(OUT, 'case05-profiles-1v8ldo.json');
  const ldoPlanPath = join(OUT, 'case05-plan-1v8ldo.json');
  writeFileSync(ldoProfilePath, JSON.stringify(ldoProfiles, null, 2), 'utf8');
  writeFileSync(ldoPlanPath, JSON.stringify(planOf([
    { designator: 'U2', from: 'ME6211C33M5G', to: 'DEMO_1V8_LDO', reason: '测试 1.8V LDO' },
  ], '把 U2 换成 1.8V 合成 LDO'), null, 2), 'utf8');
  const ldoLowOut = join(OUT, 'case05-ldo-1v8');
  const ldoLow = await runReSpin({
    projectDir: BASELINE,
    outDir: ldoLowOut,
    request: '把 U2 换成 DEMO_1V8_LDO',
    planFile: ldoPlanPath,
    profilesPath: ldoProfilePath,
  });
  assert(!ldoLow.passed && ldoLow.stage === 'adjudicate', '输出电压不一致的 LDO 应被拒绝');
  assert(ldoLow.reasons.some((r) => r.includes('输出电压') && r.includes('1.8V')), `拒绝理由应指出输出电压变化：${JSON.stringify(ldoLow.reasons)}`);
  assert(!existsSync(ldoLowOut), 'LDO 被拒后不得产生输出工程');
  checks.push('输出电压约束拦截：3.3V 板载轨不接受 1.8V LDO，整单拒绝且零写入');

  // 6. 联合约束：同计划里先把 U2 换 1.8V LDO 再把 U1 换 3.3V MCU，两个都该被拒
  const jointPlanPath = join(OUT, 'case05-plan-joint-1v8.json');
  writeFileSync(jointPlanPath, JSON.stringify(planOf([
    { designator: 'U2', from: 'ME6211C33M5G', to: 'DEMO_1V8_LDO', reason: '测试 1.8V LDO' },
    { designator: 'U1', from: 'CH32V203C8T6', to: 'STM32F103C8T6', reason: '测试 3.3V MCU' },
  ], '同时换 1.8V LDO 与 3.3V MCU'), null, 2), 'utf8');
  const jointProfiles = structuredClone(baseProfiles);
  jointProfiles.devices.DEMO_1V8_LDO = structuredClone(ldoProfiles.devices.DEMO_1V8_LDO);
  jointProfiles.compatibleSubstitutions.push({ from: 'ME6211C33M5G', to: 'DEMO_1V8_LDO', kind: 'pin-to-pin', note: '合成测试器件：仅用于验证联合电源轨约束' });
  const jointProfilePath = join(OUT, 'case05-profiles-joint.json');
  writeFileSync(jointProfilePath, JSON.stringify(jointProfiles, null, 2), 'utf8');
  const joint = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case05-joint'),
    request: '同时换 1.8V LDO 与 STM32F103C8T6',
    planFile: jointPlanPath,
    profilesPath: jointProfilePath,
  });
  assert(!joint.passed && joint.stage === 'adjudicate', '联合电源轨不兼容的计划应被拒绝');
  assert(joint.reasons.some((r) => r.includes('输出电压')), '应报告 LDO 输出电压不符');
  assert(joint.reasons.some((r) => r.includes('供电范围') && r.includes('1.8V')),
    `按联合电源轨 1.8V 应拒绝 STM32F103C8T6：${JSON.stringify(joint.reasons)}`);
  checks.push('联合电源轨约束：同计划 LDO 换成 1.8V 时，STM32F103C8T6（2.0V 起）也因此被拒');

  assert(sameDir(before, hashDir(BASELINE)), '全部通过/拒绝路径下原始基线工程都必须字节级不变');
  checks.push('基线工程字节级不变');
  return { name: '案例 5 · 电气约束、LDO 换型与多器件联合改版', checks };
}
