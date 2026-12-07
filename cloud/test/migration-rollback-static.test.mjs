import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../tools/' + path, import.meta.url), 'utf8');
const sql020 = read('020_reminder_cancel-rollback.sql');
const sql021 = read('021_job_stream-rollback.sql');
const sql022 = read('022_stream_push-rollback.sql');
const deployCheck = read('DEPLOY-CHECK.md');
const oauthChecklist = read('OAUTH-APP-REGISTRATION-CHECKLIST.md');

function stripSqlCommentsAndStrings(source) {
  return source
    .replace(/'(?:''|[^'])*'/g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\$[A-Za-z_][A-Za-z0-9_]*\$/g, ' ');
}

function matches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

function assertBalancedParentheses(source, label) {
  const clean = stripSqlCommentsAndStrings(source);
  let depth = 0;
  for (const char of clean) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    assert.ok(depth >= 0, label + ': closing parenthesis without opener');
  }
  assert.equal(depth, 0, label + ': unclosed parenthesis');
}

function assertBalancedDoBlocks(source, label) {
  const tags = [...source.matchAll(/\$[A-Za-z_][A-Za-z0-9_]*\$/g)].map(x => x[0]);
  for (const tag of new Set(tags)) {
    assert.equal(tags.filter(x => x === tag).length, 2, label + ': unpaired dollar quote ' + tag);
  }

  const blocks = [...source.matchAll(/\bDO\s+(\$[A-Za-z_][A-Za-z0-9_]*\$)([\s\S]*?)\1\s*;/gi)];
  assert.equal(blocks.length, tags.length / 2, label + ': unmatched or unparsed DO block');

  for (const block of blocks) {
    const body = stripSqlCommentsAndStrings(block[2]);
        const ifCount = matches(body.replace(/\bEND\s+IF\b/gi, ' '), /\bIF\b/gi);
    const endIfCount = matches(body, /\bEND\s+IF\b/gi);
    const endCount = matches(body, /\bEND\b/gi);
    assert.equal(endIfCount, ifCount, label + ': IF/END IF mismatch in ' + block[1]);
    assert.equal(endCount, endIfCount + 1, label + ': DO block must have exactly one final END');
  }
}

test('020-022 rollback drafts have explicit warning, one transaction and no CASCADE', () => {
  for (const [name, source] of [['020', sql020], ['021', sql021], ['022', sql022]]) {
    assert.match(source, /^-- BẢN NHÁP — CHƯA KIỂM CHỨNG TRÊN POSTGRESQL THẬT, chờ Docker/m);
    assert.equal(matches(source, /\bBEGIN\s*;/gi), 1, name + ': one transaction BEGIN');
    assert.equal(matches(source, /\bCOMMIT\s*;/gi), 1, name + ': one transaction COMMIT');
    assert.doesNotMatch(stripSqlCommentsAndStrings(source), /\bCASCADE\b/i);
    assertBalancedParentheses(source, name);
  }
});

test('all rollback DO blocks have paired dollar quotes and balanced IF/END IF', () => {
  assertBalancedDoBlocks(sql020, '020');
  assertBalancedDoBlocks(sql021, '021');
  assertBalancedDoBlocks(sql022, '022');
});

test('rollback order is 022 then 021 then 020 and matches forward dependencies', () => {
  assert.match(deployCheck, /Apply the drafts in reverse order only: 022, then 021, then 020\./);
    assert.match(readSyncMigration('020_reminder_cancel.sql'), /CREATE TABLE IF NOT EXISTS hub_job_cancel_requests/);
  assert.match(readSyncMigration('021_job_stream.sql'), /ALTER TABLE hub_job_cancel_requests ADD COLUMN IF NOT EXISTS stream_seq/);
  assert.match(readSyncMigration('022_stream_push.sql'), /hub_job_stream_seq/);
});

function readSyncMigration(name) {
  return readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
}

test('020 removes dependent index/table before schedule metadata columns', () => {
  assert.ok(sql020.indexOf('DROP INDEX IF EXISTS hub_schedule_request;') < sql020.indexOf('DROP TABLE IF EXISTS hub_job_cancel_requests;'));
  assert.ok(sql020.indexOf('DROP TABLE IF EXISTS hub_job_cancel_requests;') < sql020.indexOf('DROP COLUMN IF EXISTS deleted_at;'));
});

test('021 removes triggers before allocator and columns before sequence', () => {
  assert.ok(sql021.indexOf('DO $drop_stream_triggers$') < sql021.indexOf('DROP FUNCTION IF EXISTS hub_assign_job_stream_seq();'));
  assert.ok(sql021.indexOf('DROP FUNCTION IF EXISTS hub_assign_job_stream_seq();') < sql021.indexOf('DROP COLUMN IF EXISTS stream_seq;'));
  assert.ok(sql021.indexOf('DROP COLUMN IF EXISTS stream_seq;') < sql021.indexOf('DROP SEQUENCE IF EXISTS hub_job_stream_seq;'));
});

test('022 removes partial trigger/function and restores original platform constraint', () => {
  assert.ok(sql022.indexOf('DO $drop_partial_trigger$') < sql022.indexOf('DROP FUNCTION IF EXISTS hub_assign_partial_stream_seq();'));
  assert.ok(sql022.indexOf('DROP FUNCTION IF EXISTS hub_assign_partial_stream_seq();') < sql022.indexOf('DROP COLUMN IF EXISTS provider;'));
  assert.ok(sql022.indexOf('DROP CONSTRAINT IF EXISTS hub_devices_platform_check;') < sql022.indexOf('ADD CONSTRAINT hub_devices_platform_check'));
  assert.match(sql022, /CHECK \(platform IN \('desktop', 'ios', 'web'\)\)/);
  assert.match(sql022, /platform NOT IN \('desktop', 'ios', 'web'\)/);
});

test('DEPLOY-CHECK records A/B/C origin gates and preserves the approval boundary', () => {
  for (const marker of ['Branch A — local non-Docker origin', 'Branch B — Docker/Compose origin', 'Branch C — remote origin, ingress mismatch or upstream 5xx']) {
    assert.ok(deployCheck.includes(marker), 'missing ' + marker);
  }
          assert.match(deployCheck, /CONTRACT NOT MET — BRANCH A CONFIRMED/);
  assert.match(deployCheck, /TEST THẬT — deferred to final comprehensive acceptance/);
      for (const button of ['230', '231', '232']) assert.ok(deployCheck.includes('| ' + button + ' |'), 'missing TEST THẬT button ' + button);
    assert.match(deployCheck, /Mocked-upstream routing and static configuration checks/);
  assert.match(deployCheck, /127\.0\.0\.1:25809\/health/);
    assert.match(deployCheck, /GET `http:\/\/127\.0\.0\.1:25809\/health` and `\/login`/);
  assert.match(deployCheck, /Do not edit\s+tunnel, DNS or ingress/);
  assert.match(deployCheck, /A code commit or green unit suite does not\s+authorize deployment/);
      assert.match(deployCheck, /OAUTH-APP-REGISTRATION-CHECKLIST\.md/);
  assert.match(deployCheck, /PostgreSQL-only proof boundary for migrations 020–022/);
  assert.match(deployCheck, /WebUI origin Branch A \(local non-Docker\s+service\) does \*\*not\*\* mean PostgreSQL is available/);
});

test('OAuth checklist covers six providers, callback, DPAPI aliases and Cloud/Linux boundary', () => {
  for (const provider of ['Outlook', 'Dropbox', 'Notion', 'Discord', 'Trello', 'Telegram']) {
    assert.ok(oauthChecklist.includes(provider), 'missing ' + provider);
  }
    assert.ok(oauthChecklist.includes('https://omni-mcp.xyz/v1/oauth-mcp/callback'));
  assert.match(oauthChecklist, /offline_access.*authorization URL/);
  for (const alias of ['outlook', 'dropbox', 'notion', 'discord', 'trello', 'telegram']) {
    assert.ok(oauthChecklist.includes('`' + alias + '`'), 'missing DPAPI alias ' + alias);
  }
  for (const env of ['TOMNY_OAUTH_MCP_ENABLED', 'TOMNY_OAUTH_DPAPI_LOCAL_ENABLED', 'TOMNY_OAUTH_MCP_ENCRYPTION_KEY', 'TOMNY_OAUTH_MCP_PROVIDERS', 'TOMNY_CLOUD_ORIGIN']) {
    assert.ok(oauthChecklist.includes(env), 'missing environment name ' + env);
  }
  assert.match(oauthChecklist, /Windows-only/);
  assert.match(oauthChecklist, /Cloud\/Linux lane/);
  assert.doesNotMatch(oauthChecklist, /\b[0-9]{5,16}:[A-Za-z0-9_-]{30,}\b/);
});
