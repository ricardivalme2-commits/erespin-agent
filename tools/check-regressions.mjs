#!/usr/bin/env node
// Node.js >= 20. 用法：node tools/check-regressions.mjs <erespin-agent 仓库目录> [MusicPlayer 目录]
// 默认测试公开合成样例与仓库中的示例报告。新建 out/review-*，保留报告。模型接口仅使用本机回环。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
const root = resolve(process.argv[2] || '.');
const read = p => readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const sample = join(root, 'fixtures/baseline');
const scenarios = join(root, 'fixtures/scenarios');
const mcu = join(scenarios, 'plan-mcu-swap.json');
const ldo = join(scenarios, 'plan-ldo-lp5907.json');
if (!existsSync(mcu) || !existsSync(ldo) || !existsSync(join(root, 'src/cli.mjs'))) {
  throw Error('请将仓库根目录作为第一个参数，或在仓库根目录运行。');
}
mkdirSync(join(root, 'out'), { recursive: true });
const work = mkdtempSync(join(root, 'out/review-'));
console.log('本次测试目录', work);
const results = [];
const log = (id, name, reproduced, evidence) => {
  results.push({id, name, reproduced, evidence});
  console.log(id, reproduced ? '已复现' : '未复现', name, JSON.stringify(evidence));
};
const env = { ...process.env, ERESPIN_IGNORE_DOTENV:'1', ERESPIN_OFFLINE:'1', ERESPIN_PROVIDER:'replay',
  ERESPIN_REPLAY_FILE:join(scenarios, 'replay-plan.json'), ERESPIN_EDITOR_CHECK:'0',
  ERESPIN_REBIND_LIBRARY:'0', ERESPIN_DEBUG:'0', LCEDA_CLI:'__review_no_eda__',
  ERESPIN_API_KEY:'local-review-only', ERESPIN_MODEL:'local-review', ERESPIN_BASE_URL:'http://127.0.0.1:1/v1' };
async function run(args, extra={}) {
  try {
    return {...await promisify(execFile)(process.execPath, args, {
      cwd:root, env:{...env,...extra}, windowsHide:true, timeout:45000, maxBuffer:8*1024*1024
    }), code:0};
  } catch (e) {
    if (!Number.isInteger(e.code)) throw e;
    return {code:e.code,stdout:e.stdout,stderr:e.stderr};
  }
}
const cli = 'src/cli.mjs';
async function apply(name, project, request, plan, extra={}, flags=[]) {
  const out = join(work,name);
  const args = [cli,'apply',project,request,'--out',out,'--report',out+'.json'];
  if (plan) args.push('--plan-file',plan);
  args.push(...flags);
  const r = await run(args, extra);
  if (!r.stdout.trim()) throw Error(r.stderr || '没有收到 CLI 输出');
  return { code:r.code, out, data:JSON.parse(r.stdout) };
}
const pcb = dir => join(dir,'pcb/Board1.epcb2');
const mcuRequest = '把主控 U1 换成 STM32F103C8T6';
const ldoRequest = '仅把 U2 的 ME6211C33M5G 换成 LP5907MFX-3.3/NOPB，保持 U1 不变';
const copyWithNet = (name, before, after) => {
  const folder = join(work,name);
  cpSync(sample,folder,{recursive:true});
  const text=read(pcb(folder));
  if (!text.includes(before)) throw Error('样例网络名已变化，请更新对照条件。');
  writeFileSync(pcb(folder),text.replaceAll(before,after));
  return folder;
};
const over = copyWithNet('vin-src','VCC','5V8');
const a = await apply('vin',over,ldoRequest,ldo);
const checks = json(a.out+'.json').adjudication?.electricalChecks ?? [];
const limit = json(join(root,'profiles/devices.json')).devices['LP5907MFX-3.3/NOPB'].electrical.inputMaxV;
let exported=[];
if(a.data.transaction?.committed) {
  const x=await run([cli,'export',a.out,'--out',join(work,'power-export')]);
  if (!x.code) exported = JSON.parse(x.stdout).warnings;
}
log('A','VIN 高于目标档案上限仍提交',a.code!==1 || existsSync(a.out) || !checks.some(x=>x.kind==='input-rail' && x.passed===false && x.vinV===5.8),
  {vin:5.8,limit,passed:a.data.passed,headroom:checks.find(x=>x.kind==='dropout-headroom')?.detail,exported});

const b = await apply('u1', sample, mcuRequest, mcu);
if (b.code || !b.data.transaction?.committed) throw Error('标准 U1 样例未通过，请先核对仓库版本和夹具。');
const fields = read(pcb(b.out)).split(/\r?\n/).map((s,i)=>[i+1,s]).filter(([,s])=>s.includes('"key":"DeviceName"') && s.includes('CH32V203C8T6'));
const bom = b.data.verification.bomCheck.passed;
log('B','BOM 通过但 PCB 独立 DeviceName 属性仍是旧料',!bom || fields.length>0 || b.data.changeCount!==9,{bom,oldAttrLines:fields.map(([i])=>i)});
const saved = [read(b.out+'.json'),read(b.out+'.md')];
const c = await apply('u1',sample,mcuRequest,mcu);
const overwritten = [read(b.out+'.json')!==saved[0],read(b.out+'.md')!==saved[1]];
log('C','已有输出目录被保护，原报告却被失败重试覆盖',c.code!==1 || c.data.stage!=='preflight' || overwritten.some(Boolean),
  {retryExit:c.code,stage:c.data.stage,changedJSON:overwritten[0],changedMarkdown:overwritten[1],reportPassed:json(b.out+'.json').passed});
const replaced=await apply('u1',sample,mcuRequest,mcu,{},['--replace-output']);
assert.equal(replaced.code,0);
assert.equal(replaced.data.reportBackups.length,2);
assert.deepEqual(replaced.data.reportBackups.map(x=>read(x.backup)),saved);
assert.ok(existsSync(replaced.data.transaction.backupDir));
const failed=await apply('u1',sample,mcuRequest,join(scenarios,'plan-hallucination.json'),{},['--replace-output']);
assert.equal(failed.code,1);
assert.equal(failed.data.previousReportsPreserved,true);
assert.equal(json(b.out+'.json').passed,true);
const unreadable = copyWithNet('vout-src','3V3','VOUT_A');
const d = await apply('vout',unreadable,ldoRequest,ldo);
const check = json(d.out+'.json').adjudication?.electricalChecks?.find(x=>x.kind==='output-voltage');
log('D','无法解析的 VOUT 网名被判定为电压一致',check?.railV!==null || check?.passed!==null,check);

const e = await apply('nocli',sample,mcuRequest,mcu,{ERESPIN_OFFLINE:'0'});
log('E','模拟没有 EDA CLI 时，快速开始中的 apply 失败',e.code!==0 || !e.data.verification?.cliValidation?.every(x=>x.unavailable && x.skipped) || e.data.completion.status!=='metadata-only',
  {exit:e.code,stage:e.data.stage,reason:e.data.reasons});
const debug = await run([cli,'apply',sample,'测试','--plan-file',join(work,'missing.json'),'--json-errors'],{ERESPIN_DEBUG:'1'});
let valid = false;
try { valid = JSON.parse(debug.stderr).code==='FILE_NOT_FOUND'; } catch {}
log('F','开启调试后，结构化错误输出不再是单个 JSON',debug.code!==1 || !valid,{exit:debug.code,parseable:valid});

const load = path => import(pathToFileURL(join(root,path)).href);
const {parseCapacitanceUf} = await load('src/core/pinmap.mjs');
const uf = parseCapacitanceUf('1mF');
log('G','毫法换算到微法不正确',uf!==1000,{input:'1mF',actualUf:uf,expectedUf:1000});
const {evaluateCase} = await load('tools/model-suite-lib.mjs');
const locked = json(join(root,'docs/model-suite.json')).cases.find(x=>x.id==='locked');
const wrong = await apply('wrong-reason',sample,locked.request,join(scenarios,'plan-hallucination.json'),{},['--lock',locked.lock.join(',')]);
const verdict = evaluateCase(locked.expect,wrong.data,json(wrong.out+'.json'),wrong.code);
log('H','锁定测试接受无关的档案拒绝原因',verdict.passed || wrong.data.stage!=='adjudicate',
  {id:locked.id,stage:wrong.data.stage,reason:wrong.data.reasons,countedAsPass:verdict.passed});

let hits=0;
const server = createServer((req,res)=>{
  hits++;
  req.resume();
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({model:'local-review',choices:[{message:{content:read(mcu)}}]}));
});
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
try {
  const modelEnv={ERESPIN_PROVIDER:'openai',ERESPIN_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1'};
  const mismatch=await apply('mismatch',sample,ldoRequest,null,modelEnv);
  const mismatched = json(mismatch.out+'.json');
  log('I','本机模拟模型提出了另一个合法位号，改版仍通过',mismatch.data.passed || existsSync(mismatch.out) || mismatched.adjudication?.refusal?.code!=='SCOPE_MISMATCH' || !mismatched.plan?.replacements?.some(r=>r.designator==='U1'),
    {request:ldoRequest,actual:mismatched.plan?.replacements?.map(r=>[r.designator,r.to]),committed:mismatch.data.transaction?.committed});
  for (const [name,request,flags,code] of [
    ['no-target','给主控换型',[],1],['preview','给主控换型',['--dry-run'],0],
    ['allow','给主控换型',['--allow','U1=STM32F103C8T6'],0],
    ['wrong-target','给主控换型',['--allow','U1=GD32F103C8T6'],1],
    ['ambiguous','把 U1 换成 STM32F103C8T6 或 GD32F103C8T6',[],1],
    ['protected','保持 U1 不变',['--allow','U1'],1],
  ]) {
    const trial=await apply(name,sample,request,null,modelEnv,flags);
    assert.equal(trial.code,code,name);
    assert.equal(existsSync(trial.out),name==='allow',name);
  }
  hits=0;
  const offlineApply=await run([cli,'apply',sample,mcuRequest,'--offline','--out',join(work,'offline')],{...modelEnv,ERESPIN_REPLAY_FILE:''});
  assert.equal(offlineApply.code,1);
  const offline=await run(['tools/run-offline-tests.mjs','4'],modelEnv);
  log('J','离线测试案例 4 仍调用已配置的模型端点',hits>0 || offline.code!==0,{loopbackRequests:hits,exit:offline.code});
} finally { await new Promise(ok=>server.close(ok)); }
// 仅模拟报告层收到 changed 后处理状态，不声称实际编辑器跑出了该分支。
const {buildEcoReport}=await load('src/core/report.mjs');
const source=json(join(root,'docs/evidence/review-music-live/report.json'));
const {verification,libraryRebind,startedAt,finishedAt}=source;
const post=buildEcoReport({verification,libraryRebind,startedAt,finishedAt,requireEdaChecks:true,
  postStages:[{stage:'fix-drc',status:'changed',ran:true,passed:true,changedFiles:['pcb/PCB1.epcb2']}]});
log('K','模拟 fix-drc 留下 changed 状态，未做最终检查仍显示 eda-checked',
  post.completion.edaChecksComplete || !post.completion.needsFinalChecks || post.passed,
  {status:post.completion.status,needsFinalChecks:post.completion.needsFinalChecks,finalChecks:!!verification.finalChecks});

if(process.argv[3]) {
  const music=resolve(process.argv[3]);
  if(!existsSync(join(music,'MusicPlayer.eprj3'))) throw Error('第二个参数须指向含 MusicPlayer.eprj3 的目录。');
  const {loadProject,documentsOf}=await load('src/core/records.mjs');
  const {buildGraph}=await load('src/core/graph.mjs');
  const {capacitanceOnNet}=await load('src/core/pinmap.mjs');
  const files=loadProject(music);
  const graph=buildGraph(files);
  const profiles=json(join(root,'profiles/devices.json'));
  const measured=capacitanceOnNet(graph,'U4',profiles.devices.ME6211C33M5G.signals.VOUT);
  const values=new Map();
  for(const [path,file] of files) {
    for(const doc of documentsOf(file.records,path).filter(x=>x.docType==='DEVICE')) {
      const rec=doc.records.find(r=>r.shell.type==='META');
      const value=rec?.payload?.attributes?.Value;
      if(value) values.set(path+'::'+doc.uuid,{value,line:rec.lineNo});
    }
  }
  const capacitors=[];
  for(const c of graph.components.values()) {
    if(c.domain!=='pcb'|| !/^C\d+$/.test(c.designator))continue;
    const nets=graph.padNets.filter(p=>p.path===c.path && JSON.parse(p.id)[1]===c.id).map(p=>p.net);
    if(!nets.includes('3V3')|| !nets.includes('GND'))continue;
    const meta=values.get(c.path+'::'+c.device);
    capacitors.push({ref:c.designator,instance:c.value,device:meta?.value,metaLine:meta?.line,
      uf:parseCapacitanceUf(c.value||meta?.value||'')});
  }
  const nominal=Number(capacitors.reduce((s,c)=>s+(c.uf??0),0).toFixed(3));
  log('L','MusicPlayer 的 3V3 对地电容遗漏了 DEVICE 标称容值',
    measured.net!=='3V3' || measured.totalUf!==nominal || nominal!==40.6 || capacitors.length!==10,
    {toolUf:measured.totalUf,nominalUf:nominal,capacitors});
}
writeFileSync(join(work,'observations.json'),JSON.stringify(results,null,2)+'\n');
const n=results.filter(x=>x.reproduced).length;
console.log('共检查', results.length, '项，复现', n, '项。仅在本机测试，模型结果均为模拟。');
process.exitCode=n ? 1 : 0;
