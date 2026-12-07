import { test } from 'node:test';
import assert from 'node:assert/strict';
import { httpsOrigin, deviceName, deviceStatus, publicDevice, publicSupabaseKey } from '../src/config.mjs';
test('public configuration rejects privileged keys',()=>{
  assert.equal(publicSupabaseKey('sb_publishable_example'),'sb_publishable_example');
  assert.throws(()=>publicSupabaseKey('sb_secret_example'));
  const privileged='a.'+Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')+'.c';
  assert.throws(()=>publicSupabaseKey(privileged));
});
test('origins reject insecure and credential-bearing URLs',()=>{
  assert.equal(httpsOrigin('https://example.com/'),'https://example.com');
  for(const v of ['http://example.com','https://u:p@example.com','https://example.com/path','https://example.com/?x=1']) assert.throws(()=>httpsOrigin(v));
});
test('device status requires a recent heartbeat and respects revocation',()=>{
  const now=200000;
  assert.equal(deviceStatus({},now),'offline');
  assert.equal(deviceStatus({last_seen_at:new Date(now-1000)},now),'online');
  assert.equal(deviceStatus({last_seen_at:new Date(now-120000)},now),'offline');
  assert.equal(deviceStatus({revoked_at:new Date(now)},now),'revoked');
});
test('public device never exposes owner or credential hash',()=>{
  const row={id:'x',name:'Test',platform:'ios',credential_hash:'private',owner_id:'private'};
  assert.equal(publicDevice(row).endpoint,null);
  assert.ok(!('credential_hash' in publicDevice(row)));
  assert.ok(!('owner_id' in publicDevice(row)));
  assert.throws(()=>deviceName(' '));
});
