import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertDisposableDatabaseUrl} from './disposable-database-url.mjs';

const cloudRoot = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(resolve(cloudRoot, path), 'utf8');
const apiDockerfile = read('Dockerfile');
const runtimeDockerfile = read('runtime/Dockerfile');
const compose = read('compose.yaml');
const packageJson = JSON.parse(read('package.json'));
const bunLock = read('bun.lock');
const lockWorkspace = bunLock.slice(bunLock.indexOf('"workspaces"'), bunLock.indexOf('"packages"'));
const databaseTest = read('test/database.test.mjs');
const fishingTest = read('test/fishing.test.mjs');
const rollbackTest = read('test/migration-rollback-postgres.test.mjs');
const deployCheck = read('tools/DEPLOY-CHECK.md');

test('API image installs locked production dependencies in Bun 1.3.9 stage', () => {
  assert.match(apiDockerfile, /^FROM oven\/bun:1\.3\.9-alpine AS dependencies$/m);
  assert.match(apiDockerfile, /^COPY package\.json bun\.lock \.\/$/m);
  assert.match(apiDockerfile, /^RUN bun install --production --frozen-lockfile --ignore-scripts$/m);
  assert.match(apiDockerfile, /^FROM node:22-alpine$/m);
  assert.match(apiDockerfile, /^COPY --from=dependencies \/app\/node_modules \.\/node_modules$/m);
    for (const section of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(packageJson[section] ?? {})) {
      assert.ok(lockWorkspace.includes('"' + name + '": "' + version + '"'),
        'bun.lock is missing ' + section + ' entry for ' + name);
    }
  }
});

test('every API Dockerfile COPY source exists in the cloud build context', () => {
  const copyLines = apiDockerfile.split(/\r?\n/).filter(line => /^COPY\s/.test(line));
  assert.ok(copyLines.length > 0);
  for (const line of copyLines) {
    const tokens = line.trim().split(/\s+/).slice(1);
    if (tokens.some(token => token.startsWith('--from='))) continue;
    const args = tokens.filter(token => !token.startsWith('--'));
    const sources = args.slice(0, -1);
    assert.ok(sources.length > 0, 'COPY instruction must have at least one source: ' + line);
    for (const source of sources) {
      assert.ok(existsSync(resolve(cloudRoot, source)), 'missing Docker COPY source: ' + source);
    }
  }
});

test('API runtime suffix retains Node command, non-root user, port and entrypoint', () => {
  assert.match(apiDockerfile, /^USER node$/m);
  assert.match(apiDockerfile, /^EXPOSE 8080$/m);
  assert.match(apiDockerfile, /^CMD \["node","src\/server\.mjs"\]$/m);
  assert.doesNotMatch(apiDockerfile, /^USER root$/m);
  assert.match(apiDockerfile, /^COPY src \.\/src$/m);
  assert.match(apiDockerfile, /^COPY runtime\/worker-client\.mjs \.\/runtime\/worker-client\.mjs$/m);
  assert.match(apiDockerfile, /^COPY runtime\/token-stream\.mjs \.\/runtime\/token-stream\.mjs$/m);
  assert.match(apiDockerfile, /^COPY migrations \.\/migrations$/m);
  assert.match(apiDockerfile, /^COPY web \.\/web$/m);
});

test('Runtime image keeps its separate Node base, non-root user, port and entrypoint', () => {
  assert.match(runtimeDockerfile, /^FROM node:22-bookworm-slim$/m);
  assert.match(runtimeDockerfile, /^USER node$/m);
  assert.match(runtimeDockerfile, /^EXPOSE 8090$/m);
  assert.match(runtimeDockerfile, /^CMD \["node","service\.mjs"\]$/m);
  assert.doesNotMatch(runtimeDockerfile, /^USER root$/m);
});

test('Compose API is loopback-only and both services use read-only hardening', () => {
  assert.match(compose, /127\.0\.0\.1:8080:8080/);
  assert.match(compose, /env_file: \.env/);
  assert.equal((compose.match(/read_only: true/g) || []).length, 2);
  assert.equal((compose.match(/init: true/g) || []).length, 2);
  assert.equal((compose.match(/cap_drop:\s*\n\s*- ALL/g) || []).length, 2);
  assert.equal((compose.match(/no-new-privileges:true/g) || []).length, 2);
  assert.equal((compose.match(/tmpfs:\s*\n\s*- \/tmp/g) || []).length, 2);
  assert.doesNotMatch(compose, /privileged:\s*true/);
});

test('Compose worker is opt-in and has no published host port', () => {
  const worker = compose.split(/\n\s*worker:\s*\n/)[1];
  assert.ok(worker, 'worker service must exist');
  assert.match(worker, /profiles:\s*\["worker"\]/);
  assert.match(worker, /command:\s*\["node",\s*"src\/worker\.mjs"\]/);
  assert.doesNotMatch(worker, /^\s*ports:/m);
});

test('database, fishing and rollback suites validate the dedicated DB before connecting', () => {
  for (const [name, source] of [['database', databaseTest], ['fishing', fishingTest], ['rollback', rollbackTest]]) {
    assert.match(source, /assertDisposableDatabaseUrl\(url\)/, name + ' must validate its DB URL');
    assert.ok(source.indexOf('assertDisposableDatabaseUrl(url)') < source.indexOf('new pg.'),
      name + ' must validate before opening a connection');
  }
});

test('only the dedicated loopback disposable PostgreSQL URL is accepted', () => {
  const accepted = 'postgresql://tomny_test@127.0.0.1:55432/tomny_test';
  assert.equal(assertDisposableDatabaseUrl(accepted), accepted);
  for (const rejected of [
    'postgresql://tomny_test@db.example.com:55432/tomny_test',
    'postgresql://tomny_test@127.0.0.1:55432/production',
    'postgresql://other@127.0.0.1:55432/tomny_test',
    'postgres://tomny_test@127.0.0.1:55432/tomny_test',
    'not-a-url',
    ]) assert.throws(() => assertDisposableDatabaseUrl(rejected));
});

test('final live acceptance is explicitly deferred to buttons 230, 231 and 232', () => {
  for (const marker of [
    'TEST THẬT — deferred to final comprehensive acceptance',
            '| 230 |', '| 231 |', '| 232 |',
    'web-public-monitor', 'database.test.mjs', 'fishing.test.mjs',
    'migration-rollback-postgres.test.mjs',
  ]) assert.ok(deployCheck.includes(marker), 'missing live acceptance marker: ' + marker);
});
