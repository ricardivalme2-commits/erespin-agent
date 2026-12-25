#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { renderReview } from './render-review.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
mkdirSync(join(root,'out'),{recursive:true});
const folder=mkdtempSync(join(root,'out/demo-'));
const cases=[];
for (const [id,label,plan,stage,request] of [
  ['mcu','U1 换型','mcu-swap','apply','把 U1 换成 STM32F103C8T6'],
  ['unknown','未知型号','hallucination','adjudicate','把 U1 换成 AI9000_SUPER_MCU'],
  ['locked','锁定回滚','mcu-swap','rollback','把 U1 换成 STM32F103C8T6'],
]) {
  const out=join(folder,id),path=out+'.json';
  const child=spawnSync(process.execPath,['src/cli.mjs','apply','fixtures/baseline',request,
    '--offline','--plan-file','fixtures/scenarios/plan-'+plan+'.json','--out',out,'--report',path,
    ...(id==='locked'?['--lock','U1']:[])],{cwd:root,encoding:'utf8',
    env:{...process.env,ERESPIN_EDITOR_CHECK:'0',ERESPIN_REBIND_LIBRARY:'0',ERESPIN_IGNORE_DOTENV:'1'}});
  if (!child.stdout) throw Error(child.stderr||child.error?.message);
  const cli=JSON.parse(child.stdout), report=JSON.parse(readFileSync(path,'utf8'));
  assert.equal(child.status,id==='mcu'?0:1);
  assert.equal(cli.stage,stage);
  assert.equal(existsSync(out),id==='mcu');
  if (id==='mcu') assert.equal(report.changeCount,9);
  if (id==='unknown') assert.equal(report.adjudication.refusal.code,'UNKNOWN_DEVICE');
  if (id==='locked') assert.equal(cli.transaction.rolledBack,true);
  console.log('✓',label,stage);
  cases.push({label,report});
}
const evidence=join(root,'docs/evidence/2026-12-25/music-report.json');
if (existsSync(evidence)) cases.push({label:'MusicPlayer 实测存档',report:JSON.parse(readFileSync(evidence,'utf8'))});
const page=join(folder,'index.html');
renderReview(cases,page);
console.log('打开本地审阅页',page);
