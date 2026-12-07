// Test render-only IAM draft with synthetic inputs. Never execute rendered commands.
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const here=name=>fileURLToPath(new URL(name,import.meta.url));
const bash=process.env.TOMNY_TEST_BASH || (process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'bash');
const fixture=JSON.parse(execFileSync(process.execPath,[here('verify-deploy-policy.mjs'),'--fixture-template'],{encoding:'utf8'}));
const run=overrides=>spawnSync(bash,[here('iam-wif-draft.sh')],{env:{...process.env,...fixture.env,MSYS2_ARG_CONV_EXCL:'*',...overrides},encoding:'utf8'});
for(const mode of ['wif','operator']){
  const result=run({TOMNY_DEPLOY_PUBLISH_MODE:mode});
  assert.equal(result.status,0,'Draft render failed');
  const commands=result.stdout.split(/\r?\n/).filter(line=>line.startsWith('gcloud '));
  assert.equal(commands.length,mode==='wif'?27:22);
  assert.ok(!commands.some(line=>/roles\/(owner|editor)|allUsers|allAuthenticatedUsers|gcloud services enable/.test(line)));
  assert.equal(commands.filter(line=>line.includes('roles/secretmanager.secretAccessor')).length,5);
  assert.equal(commands.filter(line=>line.includes('roles/run.invoker')).length,2);
  assert.equal(commands.filter(line=>line.includes('roles/iam.workloadIdentityUser')).length,mode==='wif'?1:0);
  assert.equal(commands.filter(line=>line.includes('roles/artifactregistry.writer')).length,mode==='wif'?1:0);
  console.log('PASS '+mode+' render-only: '+commands.length+' commands');
}
for(const env of [{TOMNY_TASKS_REGION:'wrong'},{TOMNY_WORKER_DB_SECRET:fixture.env.TOMNY_API_DB_SECRET},{TOMNY_API_IDENTITY:fixture.env.TOMNY_EVENT_WORKER_IDENTITY},{GITHUB_OWNER_ID:''}]){
  assert.notEqual(run(env).status,0,'Unsafe fixture accepted');
}
console.log('PASS 4/4 unsafe draft inputs rejected; no rendered command executed');
