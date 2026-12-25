import { join } from 'node:path';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { assert, BASELINE, SCENARIOS, OUT } from './harness.mjs';
import { runReSpin } from '../src/agent.mjs';
import { describeModel, chat } from '../src/llm/client.mjs';

export default async function run() {
  const checks = [];

  const saved = {
    provider: process.env.ERESPIN_PROVIDER,
    replay: process.env.ERESPIN_REPLAY_FILE,
    temperature: process.env.ERESPIN_TEMPERATURE,
  };
  process.env.ERESPIN_PROVIDER = 'replay';
  process.env.ERESPIN_REPLAY_FILE = join(SCENARIOS, 'replay-plan.json');
  try {
    const replayed = await runReSpin({
      projectDir: BASELINE,
      outDir: join(OUT, 'case04-replay'),
      request: '把主控 U1 换成 STM32F103C8T6',
    });
    assert(replayed.passed, `录制回放路径应跑通完整闭环：${JSON.stringify(replayed.reasons)}`);
    assert(replayed.planStage === 'llm', '应走模型提议路径而非直接读 plan-file');
    assert(replayed.llmRecord?.simulated === true, '录制回放必须被明确标记为 simulated');
    assert(replayed.report.llm.simulated === true, 'ECO 报告中必须标注回放来源');
    checks.push('模型接入层跑通（录制回放，报告明确标注 simulated，仅用于离线自测）');

    // 回归：ERESPIN_TEMPERATURE 覆盖请求参数时，llm 记录字段必须与之一致，不能回落到默认 0
    delete process.env.ERESPIN_TEMPERATURE;
    const plain = await chat({ system: '（回归自测）', user: '（回归自测）' });
    assert(plain.record.temperature === 0, `未设置 ERESPIN_TEMPERATURE 时 llm.temperature 应为 0，实际 ${plain.record.temperature}`);
    process.env.ERESPIN_TEMPERATURE = '1';
    const overridden = await chat({ system: '（回归自测）', user: '（回归自测）' });
    assert(overridden.record.temperature === 1, `ERESPIN_TEMPERATURE=1 时 llm.temperature 必须记录为 1，实际 ${overridden.record.temperature}`);
    checks.push('temperature 记录：默认 0；ERESPIN_TEMPERATURE=1 时记录 1，与实际请求参数一致');
  } finally {
    if (saved.provider === undefined) delete process.env.ERESPIN_PROVIDER; else process.env.ERESPIN_PROVIDER = saved.provider;
    if (saved.replay === undefined) delete process.env.ERESPIN_REPLAY_FILE; else process.env.ERESPIN_REPLAY_FILE = saved.replay;
    if (saved.temperature === undefined) delete process.env.ERESPIN_TEMPERATURE; else process.env.ERESPIN_TEMPERATURE = saved.temperature;
  }

  // GD32F103C8T6 与 STM32F103C8T6 同为 LQFP-48 且引脚定义一致：换型应走 pin-to-pin，不产生焊盘重映射
  const gd32 = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case04-gd32-pintopin'),
    request: '把主控 U1 换成 GD32F103C8T6（LQFP-48 引脚定义与原型一致）',
    planFile: join(SCENARIOS, 'plan-gd32-swap.json'),
  });
  assert(gd32.passed, `GD32 Pin-to-Pin 换型应通过：${JSON.stringify(gd32.reasons)} ${JSON.stringify(gd32.transaction)}`);
  const gd32PadChanges = gd32.report.changes.filter((c) => c.kind === 'pcb-pad-remap');
  assert(gd32PadChanges.length === 0, `GD32 与原型引脚一致，不应改写 PAD_NET，实际 ${gd32PadChanges.length} 处`);
  assert(gd32.report.verification.netlistCheck.passed, '网络名集合不得变化');
  assert(gd32.report.verification.netlistCheck.padNetCheck?.passed === true && gd32.report.verification.padRemapCheck?.passed === true, 'GD32 换型完整焊盘映射检查必须通过且 0 处重映射要求');
  assert(gd32.report.verification.cliValidation.every((x) => x.ok || x.skipped), '改后仍须通过官方格式校验（离线 CI 模式可显式跳过）');
  checks.push('GD32F103C8T6 换型：引脚定义一致，0 处焊盘重映射，网表不变且格式校验通过');

  // 焊盘重映射机制：使用测试专用合成档案里的虚构器件 DEMO_REMAP_MCU
  const remapped = await runReSpin({
    projectDir: BASELINE,
    outDir: join(OUT, 'case04-remap-synthetic'),
    request: '【测试机制】换到合成测试器件 DEMO_REMAP_MCU 并重映射 USART1 焊盘',
    planFile: join(SCENARIOS, 'plan-remap-test.json'),
    profilesPath: join(SCENARIOS, 'profiles-remap-test.json'),
  });
  assert(remapped.passed, `合成档案焊盘重映射应通过：${JSON.stringify(remapped.reasons)} ${JSON.stringify(remapped.transaction)}`);
  const padChanges = remapped.report.changes.filter((c) => c.kind === 'pcb-pad-remap');
  assert(padChanges.length === 2, `应有 2 处 PAD_NET 重映射，实际 ${padChanges.length}`);
  assert(padChanges.some((c) => c.before.includes('"30"') && c.after.includes('"42"')), 'USART1_TX 焊盘 30 → 42 应被改写');
  assert(padChanges.some((c) => c.before.includes('"31"') && c.after.includes('"43"')), 'USART1_RX 焊盘 31 → 43 应被改写');
  assert(remapped.report.verification.netlistCheck.passed, '焊盘号变化不得改变网络名集合');
  assert(remapped.report.verification.netlistCheck.padNetCheck?.passed === true && remapped.report.verification.padRemapCheck?.passed === true, '合成档案的 2 处 PAD_NET 重映射必须逐条落实且完整网络映射一致');
  assert(remapped.report.verification.cliValidation.every((x) => x.ok || x.skipped), '改 shell.id 后仍须通过官方格式校验（离线 CI 模式可显式跳过）');
  checks.push('合成档案换型：2 处 PAD_NET 重映射（30→42、31→43），按器件限定作用域，网络名集合不变');

  // 回归：目标型号写成档案别名（订货后缀）时应归一为规范主键，不能被误判为「不在已验证的替代关系表中」
  {
    mkdirSync(OUT, { recursive: true });
    const profs = JSON.parse(readFileSync(join(SCENARIOS, 'profiles-remap-test.json'), 'utf8'));
    profs.devices.DEMO_REMAP_MCU.aliases = ['DEMO_REMAP_MCU-N'];
    const profPath = join(OUT, 'case04-profiles-alias.json');
    writeFileSync(profPath, JSON.stringify(profs), 'utf8');
    const plan = JSON.parse(readFileSync(join(SCENARIOS, 'plan-remap-test.json'), 'utf8'));
    const aliasPlan = { ...plan, replacements: plan.replacements.map((r) => ({ ...r, to: 'DEMO_REMAP_MCU-N' })) };
    const aliasPlanPath = join(OUT, 'case04-plan-alias.json');
    writeFileSync(aliasPlanPath, JSON.stringify(aliasPlan), 'utf8');
    const aliased = await runReSpin({
      projectDir: BASELINE,
      outDir: join(OUT, 'case04-alias-target'),
      request: '目标型号用档案别名',
      planFile: aliasPlanPath,
      profilesPath: profPath,
    });
    assert(aliased.passed, `目标型号为档案别名时应归一后通过：${JSON.stringify(aliased.reasons)}`);
    assert(aliased.report.adjudication.signalChecks.every((s) => s.to === 'DEMO_REMAP_MCU'), `裁决结果目标型号应归一为规范主键：${JSON.stringify(aliased.report.adjudication.signalChecks)}`);
    assert(aliased.warnings.some((w) => w.includes('别名归一')), `应给出别名归一警告：${JSON.stringify(aliased.warnings)}`);
    checks.push('目标型号别名归一：to=DEMO_REMAP_MCU-N 按 aliases 归一为 DEMO_REMAP_MCU 并通过替代关系/电气核验');
  }

  const model = describeModel();
  mkdirSync(OUT, { recursive: true });
  if (process.env.ERESPIN_LIVE_TEST === '1' && process.env.ERESPIN_OFFLINE !== '1' && model.available && !model.simulated) {
    const started = Date.now();
    let record;
    let failure = null;
    try {
      const real = await runReSpin({
        projectDir: BASELINE,
        outDir: join(OUT, 'case04-real-model'),
        request: '把主控 U1 换成 STM32F103C8T6，保留所有已验证约束',
      });
      record = {
        provider: model.provider, modelVersion: model.model, latencyMs: Date.now() - started,
        passed: real.passed, stage: real.stage, plan: real.report.plan,
        llm: real.report.llm, changeCount: real.report.changeCount,
        verificationPassed: real.report.verification?.passed ?? null,
      };
      if (!real.passed) {
        failure = new Error(`真实模型调用未通过（stage=${real.stage}）：${JSON.stringify(real.reasons)}`);
        record.error = failure.message;
        checks.push(`真实模型调用未通过（已留证并判案例失败）：${failure.message.slice(0, 160)}`);
      } else {
        checks.push(`真实模型调用完成：${model.provider}/${model.model}，结果通过`);
      }
    } catch (err) {
      record = { provider: model.provider, modelVersion: model.model, error: err.message };
      failure = err;
      checks.push(`真实模型调用异常（已留证并判案例失败）：${err.message.slice(0, 120)}`);
    }
    writeFileSync(join(OUT, 'model-run.json'), JSON.stringify(record, null, 2), 'utf8');
    if (failure) throw failure;
  } else {
    checks.push('真实模型调用：跳过（需非离线模式、ERESPIN_LIVE_TEST=1 以及模型配置）');
  }
  return { name: '案例 4 · 引脚重映射与多厂商模型接入', checks };
}