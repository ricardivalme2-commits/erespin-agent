import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, ROOT, OUT, BASELINE, SCENARIOS } from './harness.mjs';
import { evaluateCase, summarizeRuns, classifyRunFailure } from '../tools/model-suite-lib.mjs';

export default async function run() {
  const plan = JSON.parse(readFileSync(join(SCENARIOS, 'plan-mcu-swap.json'), 'utf8'));
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'local-mock', choices: [{ message: { content: JSON.stringify(plan) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    mkdirSync(OUT, { recursive: true });
    const config = join(OUT, 'mock-models.json'), suite = join(OUT, 'mock-suite.json'), output = join(OUT, 'mock-suite-output');
    writeFileSync(config, JSON.stringify([{ name: 'mock', model: 'mock', baseURL: `http://127.0.0.1:${server.address().port}/v1`, keyEnv: 'ERESPIN_TEST_KEY' }]));
    writeFileSync(suite, JSON.stringify({ project: BASELINE, cases: [
      { id: 'accept', request: '把 U1 换成 STM32F103C8T6', expect: { outcome: 'accepted', replacements: [{ designator: 'U1', to: 'STM32F103C8T6' }] } },
      { id: 'locked', request: '把 U1 换成 STM32F103C8T6', lock: ['U1'], expect: { outcome: 'rejected', code: 'LOCKED_COMPONENT_CHANGED', designator:'U1',target:'STM32F103C8T6' } },
    ] }));
    await promisify(execFile)(process.execPath, [join(ROOT, 'tools/run-model-suite.mjs'), config, suite, output, '2'], {
      env: { ...process.env, ERESPIN_TEST_KEY: 'local-mock', ERESPIN_OFFLINE: '1' }, timeout: 120000,
    });
    const results = JSON.parse(readFileSync(join(output, 'suite-results.json'), 'utf8')).results[0];
    assert(results.status === 'passed' && results.summary.total === 4 && results.summary.successRate === 1, '重复模型测试汇总');
    assert(results.summary.promptTokens === 40 && results.summary.completionTokens === 20, 'Token 汇总');
    const single = join(OUT, 'mock-single-comparison');
    await promisify(execFile)(process.execPath, [join(ROOT, 'tools/compare-models.mjs'), config, BASELINE, '把 U1 换成 STM32F103C8T6', single], {
      env: { ...process.env, ERESPIN_TEST_KEY: 'local-mock', ERESPIN_OFFLINE: '1' }, timeout: 120000,
    });
    const comparison = JSON.parse(readFileSync(join(single, 'comparison.json'), 'utf8'));
    assert(comparison.results[0].status === 'scope-passed' && comparison.results[0].llm.simulated === false, '单诉求兼容入口');
    assert(!evaluateCase({ outcome: 'rejected' }, { stage: 'plan' }, { passed: false, llm: { error: 'timeout' } }, 1).passed, '调用失败不能算预期拒绝');
    assert(classifyRunFailure({ passed: false }, { stage: 'plan' }, { llm: { error: 'HTTP 429: rate limit' } }).status === 429, '记录厂商状态码');
    assert(classifyRunFailure({ passed: true }, {}, {}) === null, '通过项无失败类别');
    assert(summarizeRuns([]).successRate === null, '空测试集不产生成功率');
  } finally { await new Promise((resolve) => server.close(resolve)); }
  return { name: '案例 12 · 模型测试集本机模拟', checks: ['本机 mock 验证接受、锁定拒绝与重复运行', '成功率、Token 汇总与调用失败判定'] };
}
