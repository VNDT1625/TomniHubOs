import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { localAgentDeviceRoute } from '../src/local-agent-channel.mjs';

const channelId = randomUUID();
const sessionId = randomUUID();
const request = {
  path: '/v1/local-agent-channel/' + channelId + '/claim',
  method: 'POST',
  enabled: true,
  body: async () => ({ sessionId }),
  transaction: async () => assert.fail('unexpected database access'),
};

test('disabled channel stops before checking for a job', async () => {
  await assert.rejects(localAgentDeviceRoute({ ...request, enabled: false }), { status: 503 });
});

test('enrollment credential cannot claim local work', async () => {
  await assert.rejects(localAgentDeviceRoute({ ...request, credential: 'device-enrollment-fixture' }), { status: 401 });
});

test('a scoped credential cannot claim under another Agent session', async () => {
  const credential = 'tnj1_' + randomBytes(32).toString('base64url');
  let queries = 0;
  const transaction = fn => fn({ query: async () => {
    assert.equal(++queries, 1);
    return { rowCount: 1, rows: [{ id: channelId, session_id: randomUUID() }] };
  } });
  await assert.rejects(localAgentDeviceRoute({ ...request, credential, transaction }), { status: 403 });
  assert.equal(queries, 1);
});
