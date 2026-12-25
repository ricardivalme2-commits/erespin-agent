#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function diffFields(change) {
  const result = [];
  function visit(a,b,key) {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      for (const field of new Set([...Object.keys(a),...Object.keys(b)]))
        visit(a[field], b[field], key ? key+'.'+field : field);
      return;
    }
    const str = x => typeof x === 'string' ? x : JSON.stringify(x) ?? '（缺失）';
    const attr = key==='value' && change.after?.key;
    result.push([change.path,change.lineNo,change.designator,attr||key||change.kind,str(a),str(b)]);
  }
  visit(change.before,change.after,'');
  return result;
}

function compact({label,report:r}) {
  if (r.schema !== 'erespin-eco-report/1' || !r.completion) throw Error('需要 ReSpin ECO JSON 报告');
  const v=r.verification ?? {}, a=r.adjudication ?? {}, l=r.libraryRebind ?? {};
  const last=v.finalChecks ?? (l.status==='applied'?l.verification:v) ?? {};
  const d=last.editorDrc, f=last.formats ?? last.cliValidation ?? [];
  const docs=(l.items??[]).flatMap(i=>i.addedDocs??[]);
  const notes=[
    ...(a.reasons??[]), ...(v.lockCheck?.violations??[]).map(x=>[x.designator,x.code,x.message].filter(Boolean).join(' · ')),
    ...(a.warnings??[]), ...(v.residualReferenceCheck?.items??[]).map(x=>'待重绑 · '+x.designator+' / '+x.domain+' / '+x.field+' · '+x.value),
    ...(l.failures??[]).map(x=>x.reason),
  ];
  const signals=(a.signalChecks??[]).flatMap(s=>(s.coverage??[]).map(b=>
    `${s.designator} · 档案核对 ${s.signalCount} 个信号 · ${b.path} 已接网焊盘覆盖 ${b.covered}/${b.connected} · 未覆盖 ${b.uncovered.join('、')||'无'}`));
  return {label, request:r.request, passed:r.passed,status:r.completion.status,output:!!r.outputDir,
    devices:(r.plan?.replacements??[]).map(x=>[x.designator,x.from,x.to]),lines:r.changeCount,
    rows:(r.changes??[]).flatMap(diffFields), notes, signals,
    checks:(a.electricalChecks??[]).map(x=>[x.passed,x.detail]), rebind:l.status,
    rebindLines:(l.items??[]).reduce((s,i)=>s+(i.changedLines??0),0),docs:docs.map(x=>[x.file,x.docType,x.lines]),
    format:r.completion.formatComplete?`${f.length} 文件 · 共 ${f.reduce((n,x)=>n+x.errorCount,0)} 条错误，新增 ${f.reduce((n,x)=>n+(x.newErrorCount??0),0)} 条`:'未完成',
    drc:d?.ran?`${d.baseline?.itemCount} → ${d.after?.itemCount} · 新增阻断 ${d.newViolationCount}，新增警告 ${d.newWarningCount}`:'未执行',
    drcItems:Object.entries(d?.after?.byType??{}), bom:v.bomCheck?.passed, net:v.netlistCheck?.passed,
    locked:v.lockCheck?.passed,strict:r.completion.edaChecksComplete};
}

export function renderReview(cases,output) {
  const data=JSON.stringify(cases.map(compact)).replaceAll('<','\\u003c');
  const html=readFileSync(new URL('./review-page.html',import.meta.url),'utf8').replace('/*DATA*/',()=>data);
  mkdirSync(dirname(output),{recursive:true});
  writeFileSync(output,html,{flag:'wx'});
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [file,output]=process.argv.slice(2);
  if (!file || !output) throw Error('用法 node tools/render-review.mjs report.json review.html');
  renderReview([{label:'工程改版',report:JSON.parse(readFileSync(file,'utf8'))}],output);
}
