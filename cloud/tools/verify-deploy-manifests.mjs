// Offline policy gate. Production identifiers come exclusively from the environment.
// Never log manifests, environment values, raw exceptions or credentials.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { eventManifests } from '../runtime/cloud-run-event-config.mjs';
import { canonicalRunOrigin } from '../runtime/worker-client.mjs';

const REGION = 'asia-southeast1';
const roles = ['runtime', 'worker', 'api'];
const shape = {
  runtime: ['runtime/service.mjs', '2', '2Gi', 1, 180, 8090, 'TOMNY_RUNTIME_IDENTITY'],
  worker: ['src/event-worker.mjs', '1', '512Mi', 1, 180, 8080, 'TOMNY_EVENT_WORKER_IDENTITY'],
  api: ['src/server.mjs', '1', '512Mi', 4, 45, 8080, 'TOMNY_API_IDENTITY'],
};
const refs = {
  runtime: { TOMNY_HEADLESS_SERVICE_KEY: 'TOMNY_RUNTIME_AUTH_SECRET', TOMNY_TEXT_API_KEY: 'TOMNY_RUNTIME_MODEL_SECRET' },
  worker: { TOMNY_HEADLESS_SERVICE_KEY: 'TOMNY_RUNTIME_AUTH_SECRET', TOMNY_HUB_DATABASE_URL: 'TOMNY_WORKER_DB_SECRET' },
  api: { TOMNY_HUB_DATABASE_URL: 'TOMNY_API_DB_SECRET' },
};
const secretKeys = [...new Set(Object.values(refs).flatMap(Object.values))];
const sharedVars = [
  'TOMNY_CLOUD_WORKER_ENABLED', 'TOMNY_EVENT_HEADLESS_ENABLED', 'TOMNY_TEXT_PILOT_ENABLED',
  'TOMNY_TEXT_API_ORIGIN', 'TOMNY_TEXT_MODEL', 'TOMNY_TEXT_PILOT_ACCOUNTS', 'TOMNY_TEXT_DAILY_CALLS',
  'TOMNY_HEADLESS_PILOT_ENABLED', 'TOMNY_HEADLESS_PILOT_ACCOUNT', 'TOMNY_HEADLESS_AUTH_MODE',
  'TOMNY_HEADLESS_SERVICE_ORIGIN', 'TOMNY_TASKS_PROJECT', 'TOMNY_TASKS_REGION', 'TOMNY_TASKS_QUEUE',
  'TOMNY_TASKS_INVOKER', 'TOMNY_SUPABASE_URL', 'TOMNY_SUPABASE_ANON_KEY',
  'TOMNY_COMPUTE_ENTITLEMENTS_ENABLED', 'TOMNY_COMPUTE_TRIAL_PLAN',
];
const plainVars = {
  runtime: ['TOMNY_RUNTIME_SERVICE_ENABLED', 'TOMNY_TEXT_API_ORIGIN', 'TOMNY_TEXT_MODEL', 'TOMNY_TEXT_REPORT_USAGE'],
  worker: [...sharedVars, 'TOMNY_EVENT_WORKER_PRIVATE'],
  api: [...sharedVars, 'TOMNY_EVENT_WORKER_ORIGIN', 'TOMNY_CLOUD_ORIGIN'],
};
class PolicyError extends Error {}
function check(ok, label) { if (!ok) throw new PolicyError(label); }
function required(env, key) {
  const v = env[key];
  check(typeof v === 'string' && v.length > 0 && v === v.trim(), 'Missing or invalid environment variable: ' + key);
  return v;
}
function equal(a, b, label) { check(isDeepStrictEqual(a, b), label); }
function origin(value, pattern) { return typeof value === 'string' && pattern.test(value); }
function inputs(env) {
  const project = required(env, 'PROJECT_ID');
  check(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project), 'Invalid project ID format');
  equal(required(env, 'TOMNY_TASKS_PROJECT'), project, 'Queue project mismatch');
  equal(required(env, 'TOMNY_TASKS_REGION'), REGION, 'Queue region must be Singapore');
  const image = required(env, 'TOMNY_RUNTIME_IMAGE');
  const prefix = REGION + '-docker.pkg.dev/' + project + '/';
  check(image.startsWith(prefix) && /^[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/.test(image.slice(prefix.length)), 'Image must be digest-pinned in the Singapore project registry');
  const supabase = required(env, 'TOMNY_SUPABASE_URL');
  check(origin(supabase, /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/), 'Invalid Supabase origin');
  equal(supabase, required(env, 'TOMNY_DEPLOY_APPROVED_SUPABASE_URL'), 'Supabase origin does not match independently approved target');
  // URL alone cannot prove the physical Supabase region: verify it in Dashboard.
  const owner = required(env, 'TOMNY_HEADLESS_PILOT_ACCOUNT');
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner), 'Invalid pilot account format');
  equal(required(env, 'TOMNY_TEXT_PILOT_ACCOUNTS'), owner, 'Pilot must contain exactly one account');
  check(/^(?:[1-9]|1[0-9]|20)$/.test(required(env, 'TOMNY_TEXT_DAILY_CALLS')), 'Daily call cap must be 1–20');
  equal(required(env, 'TOMNY_COMPUTE_ENTITLEMENTS_ENABLED'), 'true', 'Entitlements must be enabled');
  required(env, 'TOMNY_COMPUTE_TRIAL_PLAN');
  required(env, 'TOMNY_TASKS_QUEUE');
    check(/^sb_publishable_[A-Za-z0-9_-]+$/.test(required(env, 'TOMNY_SUPABASE_ANON_KEY')), 'Supabase publishable key required; privileged keys forbidden');
  const ids = [...roles.map(role => required(env, shape[role][6])), required(env, 'TOMNY_TASKS_INVOKER')];
  for (const id of ids) check(/^[a-z][a-z0-9-]+@/.test(id) && id.endsWith('@' + project + '.iam.gserviceaccount.com'), 'Identity must belong to approved project');
  check(new Set(ids).size === 4, 'Runtime, worker, API and dispatch identities must be distinct');
  const names = secretKeys.map(key => {
    const name = required(env, key);
    check(/^[A-Za-z0-9_-]{1,120}$/.test(name), 'Invalid secret reference format: ' + key);
    check(/^[1-9][0-9]*$/.test(required(env, key + '_VERSION')), 'Secret version must be numeric: ' + key);
    return name;
  });
  check(new Set(names).size === 4, 'Four distinct secret references required');
  for (const key of ['TOMNY_HEADLESS_SERVICE_ORIGIN', 'TOMNY_EVENT_WORKER_ORIGIN'])
    check(canonicalRunOrigin(required(env, key))===env[key], 'Canonical Cloud Run origin required: ' + key);
  check(env.TOMNY_HEADLESS_SERVICE_ORIGIN.replace(/\/$/, '') !== env.TOMNY_EVENT_WORKER_ORIGIN.replace(/\/$/, ''), 'Runtime and worker origins must differ');
  return { image };
}
function render(env) {
  try { return Object.fromEntries(roles.map(role => [role, eventManifests(env, role)])); }
  catch { throw new PolicyError('Renderer rejected environment configuration; inspect inputs privately'); }
}
export function verifyDeploy(env, documents) {
  const { image } = inputs(env);
  const expected = render(env);
  const manifests = documents ?? expected;
  const names = new Set();
  for (const role of roles) {
    const m = manifests[role], a = m?.metadata?.annotations, t = m?.spec?.template, b = t?.metadata?.annotations, s = t?.spec, c = s?.containers?.[0];
    const [entry, cpu, memory, concurrency, timeout, port, identity] = shape[role];
    check(m?.apiVersion === 'serving.knative.dev/v1' && m.kind === 'Service' && typeof m.metadata.name === 'string' && !names.has(m.metadata.name), role + ': service shape/name');
    names.add(m.metadata.name);
    check(a?.['run.googleapis.com/minScale'] === '0' && a?.['run.googleapis.com/maxScale'] === '1' && a?.['run.googleapis.com/invoker-iam-disabled'] === 'false', role + ': min/max/IAM');
    check(b?.['autoscaling.knative.dev/minScale'] === '0' && b?.['autoscaling.knative.dev/maxScale'] === '1' && b?.['run.googleapis.com/cpu-throttling'] === 'true' && b?.['run.googleapis.com/startup-cpu-boost'] === 'false', role + ': revision scaling/CPU');
    check(!s.vpcAccess && !b['run.googleapis.com/vpc-access-connector'] && !b['run.googleapis.com/network-interfaces'], role + ': VPC not allowed');
    check(s.containers.length === 1 && c.image === image && c.command?.join(',') === 'node' && c.args?.join(',') === entry, role + ': image/entrypoint');
    check(c.resources?.limits?.cpu === cpu && c.resources?.limits?.memory === memory && s.containerConcurrency === concurrency && s.timeoutSeconds === timeout && c.ports?.length === 1 && c.ports[0].containerPort === port, role + ': resource bounds');
    equal(s.serviceAccountName, env[identity], role + ': service identity mismatch');
    const variables = Object.fromEntries((c.env ?? []).map(v => [v.name, v]));
    check(Object.keys(variables).length === c.env.length, role + ': duplicate variables');
        const allowed = new Set([...plainVars[role], ...Object.keys(refs[role])]);
    check(Object.keys(variables).every(key => allowed.has(key)), role + ': unexpected environment variable');
    for (const key of plainVars[role]) {
      if (key === 'TOMNY_CLOUD_ORIGIN' && !env[key]) continue;
      const variable = variables[key];
      check(variable && typeof variable.value === 'string' && !variable.valueFrom, role + ': missing or invalid plain variable');
    }
    const flags = role === 'runtime' ? { TOMNY_RUNTIME_SERVICE_ENABLED: 'true' } : {
      TOMNY_CLOUD_WORKER_ENABLED: 'false', TOMNY_EVENT_HEADLESS_ENABLED: 'true',
      TOMNY_TEXT_PILOT_ENABLED: 'true', TOMNY_HEADLESS_PILOT_ENABLED: 'true',
      TOMNY_HEADLESS_AUTH_MODE: 'cloud-run', TOMNY_COMPUTE_ENTITLEMENTS_ENABLED: 'true',
      ...(role === 'worker' ? { TOMNY_EVENT_WORKER_PRIVATE: 'true' } : {}),
    };
    for (const [key, value] of Object.entries(flags)) equal(variables[key]?.value, value, role + ': pilot flag mismatch');
    if (role !== 'runtime') {
      for (const key of ['TOMNY_SUPABASE_URL', 'TOMNY_SUPABASE_ANON_KEY', 'TOMNY_TEXT_PILOT_ACCOUNTS',
        'TOMNY_HEADLESS_PILOT_ACCOUNT', 'TOMNY_TEXT_DAILY_CALLS', 'TOMNY_TASKS_PROJECT', 'TOMNY_TASKS_REGION',
        'TOMNY_TASKS_QUEUE', 'TOMNY_TASKS_INVOKER', 'TOMNY_COMPUTE_TRIAL_PLAN'])
        equal(variables[key]?.value, env[key], role + ': approved environment mismatch');
    }
    const actualRefs = Object.entries(variables).filter(([, v]) => v.valueFrom);
    equal(actualRefs.length, Object.keys(refs[role]).length, role + ': unexpected secret reference count');
    for (const [key, source] of Object.entries(refs[role])) {
      equal(variables[key], { name: key, valueFrom: { secretKeyRef: { name: env[source], key: env[source + '_VERSION'] } } }, role + ': secret reference mismatch');
    }
    // Compare the complete rendered manifest, not only a subset of flags. Extra
    // containers, environment variables, mounts, network settings, or IAM switches
    // are rejected; error labels never include actual values.
    equal(m, expected[role], role + ': manifest differs from approved renderer inputs');
  }
  const cleanup = JSON.parse(readFileSync(new URL('../runtime/registry-cleanup.json', import.meta.url), 'utf8'));
  check(cleanup.some(x => x.action?.type === 'Delete' && x.condition?.tagState === 'any') && cleanup.some(x => x.action?.type === 'Keep' && x.mostRecentVersions?.keepCount === 2), 'Registry retention policy mismatch');
  return 'PASS offline: 3 services; Singapore; pinned image; distinct identities and secret references; min-0/max-1; bounded pilot';
}
function fixture() {
  const project = 'fixture-' + randomUUID().slice(0, 8);
  const account = randomUUID();
  const sa = role => role + '@' + project + '.iam.gserviceaccount.com';
  const target = 'https://' + randomUUID().replaceAll('-', '') + '.supabase.co';
  const env = {
    PROJECT_ID: project, TOMNY_TASKS_PROJECT: project, TOMNY_TASKS_REGION: REGION,
    TOMNY_TASKS_QUEUE: 'fixture-queue', TOMNY_RUNTIME_IMAGE: REGION + '-docker.pkg.dev/' + project + '/fixture/image@sha256:' + 'a'.repeat(64),
    TOMNY_RUNTIME_IDENTITY: sa('runtime'), TOMNY_EVENT_WORKER_IDENTITY: sa('worker'), TOMNY_API_IDENTITY: sa('api'), TOMNY_TASKS_INVOKER: sa('dispatch'),
    TOMNY_SUPABASE_URL: target, TOMNY_DEPLOY_APPROVED_SUPABASE_URL: target, TOMNY_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
    TOMNY_HEADLESS_PILOT_ACCOUNT: account, TOMNY_TEXT_PILOT_ACCOUNTS: account, TOMNY_TEXT_DAILY_CALLS: '20',
    TOMNY_COMPUTE_ENTITLEMENTS_ENABLED: 'true', TOMNY_COMPUTE_TRIAL_PLAN: 'fixture-plan',
    TOMNY_TEXT_API_ORIGIN: 'https://model.invalid', TOMNY_TEXT_MODEL: 'fixture-model',
    TOMNY_HEADLESS_SERVICE_ORIGIN: 'https://fixture-runtime.run.app', TOMNY_EVENT_WORKER_ORIGIN: 'https://fixture-worker.run.app',
  };
  for (const key of secretKeys) { env[key] = 'fixture-' + randomUUID(); env[key + '_VERSION'] = '1'; }
  return env;
}
function selfTest() {
  const env = fixture(), docs = render(env);
    verifyDeploy(env); verifyDeploy(env, docs);
  verifyDeploy({...env,TOMNY_HEADLESS_SERVICE_ORIGIN:'https://fixture-runtime.asia-southeast1.run.app',TOMNY_EVENT_WORKER_ORIGIN:'https://fixture-worker.asia-southeast1.run.app'});
  const failures = [
    e => delete e.PROJECT_ID, e => e.TOMNY_TASKS_REGION = 'wrong-region',
    e => e.TOMNY_TASKS_PROJECT = 'wrong-project', e => e.TOMNY_RUNTIME_IMAGE = 'image:latest',
    e => e.TOMNY_API_IDENTITY = e.TOMNY_EVENT_WORKER_IDENTITY,
    e => e.TOMNY_TASKS_INVOKER = e.TOMNY_RUNTIME_IDENTITY,
    e => e.TOMNY_API_DB_SECRET = e.TOMNY_WORKER_DB_SECRET,
    e => e.TOMNY_RUNTIME_AUTH_SECRET_VERSION = 'latest',
    e => e.TOMNY_SUPABASE_URL = 'https://other.invalid',
    e => e.TOMNY_TEXT_PILOT_ACCOUNTS += ',' + randomUUID(),
    e => e.TOMNY_TEXT_DAILY_CALLS = '21',
    e => e.TOMNY_COMPUTE_ENTITLEMENTS_ENABLED = 'false',
    e => delete e.TOMNY_DEPLOY_APPROVED_SUPABASE_URL,
        e => e.TOMNY_EVENT_WORKER_ORIGIN = e.TOMNY_HEADLESS_SERVICE_ORIGIN,
    e => e.TOMNY_SUPABASE_ANON_KEY = 'fixture-privileged-key',
  ];
  const manifestFailures = [
    m => m.api.metadata.annotations['run.googleapis.com/minScale'] = '1',
    m => m.worker.metadata.annotations['run.googleapis.com/invoker-iam-disabled'] = 'true',
    m => m.runtime.spec.template.metadata.annotations['run.googleapis.com/cpu-throttling'] = 'false',
    m => m.runtime.spec.template.metadata.annotations['run.googleapis.com/vpc-access-connector'] = 'fixture-connector',
    m => m.api.spec.template.spec.containers[0].image = 'image:latest',
    m => m.worker.spec.template.spec.serviceAccountName = env.TOMNY_API_IDENTITY,
    m => m.api.spec.template.spec.containers[0].env.push({name:'TOMNY_TEXT_API_KEY',value:'fixture-only'}),
    m => m.runtime.spec.template.spec.containers[0].env.find(v => v.name === 'TOMNY_HEADLESS_SERVICE_KEY').valueFrom.secretKeyRef.key = 'latest',
    m => m.api.spec.template.spec.containers[0].env.find(v => v.name === 'TOMNY_CLOUD_WORKER_ENABLED').value = 'true',
    m => m.api.spec.template.spec.containers.push({image:'fixture'}),
        m => m.api.spec.template.spec.containers[0].env.find(v => v.name === 'TOMNY_HEADLESS_PILOT_ACCOUNT').value = randomUUID(),
    m => m.worker.spec.template.spec.containers[0].env.push({name:'UNREVIEWED_ENV',value:'fixture'}),
    m => m.runtime.spec.template.spec.containers[0].env.find(v => v.name === 'TOMNY_HEADLESS_SERVICE_KEY').value = 'fixture-only',
  ];
  const rejected = fn => { let denied = false; try { fn(); } catch (e) { if (!(e instanceof PolicyError)) throw e; denied = true; } check(denied, 'Negative fixture accepted'); };
  for (const mutate of failures) { const e = {...env}; mutate(e); rejected(() => verifyDeploy(e)); }
  for (const mutate of manifestFailures) { const m = structuredClone(docs); mutate(m); rejected(() => verifyDeploy(env, m)); }
  console.log('PASS ' + (3 + failures.length + manifestFailures.length) + '/' + (3 + failures.length + manifestFailures.length) + ' fixtures (rendered + supplied manifests, negative cases)');
}
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') selfTest();
  else {
    check(args.length === 0 || args.length === 3, 'Usage: node verify-deploy-manifests.mjs [runtime.json worker.json api.json] or --self-test');
    const docs = args.length ? Object.fromEntries(roles.map((role,i) => [role, JSON.parse(readFileSync(args[i], 'utf8'))])) : undefined;
    console.log(verifyDeploy(process.env, docs));
  }
  console.log('OFFLINE ONLY: live IAM, Supabase region, resource inventory, Billing and service health require separate verification');
} catch (e) {
  console.error('FAIL deploy policy: ' + (e instanceof PolicyError ? e.message : 'invalid input or internal error; details suppressed'));
  process.exitCode = 1;
}
