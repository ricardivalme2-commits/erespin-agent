import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';

export function suiteSource(root, models, suite) {
  const paths = ['src','schemas','profiles',suite.project,'tools/run-model-suite.mjs',
    'tools/run-model-case.mjs','tools/model-suite-lib.mjs','tools/suite-source.mjs'];
  const hash = createHash('sha256');
  function visit(file) {
    if (statSync(file).isDirectory()) {
      for (const entry of readdirSync(file,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
        if (entry.isSymbolicLink() || ['.git','.erespin','node_modules'].includes(entry.name)) continue;
        visit(join(file,entry.name));
      }
    } else {
      const name = relative(root,file).replaceAll('\\','/');
      const bytes = readFileSync(file);
      hash.update(JSON.stringify([name,bytes.length])).update(bytes);
    }
  }
  for (const p of paths) visit(resolve(root,p));
  const config = models.map(({name,model,baseURL,temperature=0,minIntervalMs=0,timeoutMs=150000,runTimeoutMs=600000})=>{
    const url = new URL(baseURL);
    return {name,model,endpoint:url.origin+url.pathname,temperature,minIntervalMs,timeoutMs,runTimeoutMs};
  });
  hash.update(JSON.stringify([suite,config]));
  function git(...args) {
    try { return execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(); }
    catch { return null; }
  }
  const status = git('status','--porcelain','--',...paths);
  return { startedAt:new Date().toISOString(),baseRevision:git('rev-parse','HEAD'),dirty:status===null?null:!!status,
    inputSha256:hash.digest('hex'),suiteSha256:createHash('sha256').update(JSON.stringify(suite)).digest('hex'),
    fingerprintScope:'src, schemas, profiles, project, suite runner and scorer bytes, parsed suite and public model settings',
    models:config };
}
