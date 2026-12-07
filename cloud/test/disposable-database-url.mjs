import assert from 'node:assert/strict';

export function assertDisposableDatabaseUrl(value) {
  assert.equal(typeof value, 'string', 'TOMNY_CLOUD_TEST_DATABASE_URL must be set');
  let target;
  try {
    target = new URL(value);
  } catch {
    assert.fail('TOMNY_CLOUD_TEST_DATABASE_URL must be a valid PostgreSQL URL');
  }

  assert.equal(target.protocol, 'postgresql:', 'test database must use PostgreSQL');
  assert.equal(target.hostname, '127.0.0.1', 'test database must be loopback-only');
  assert.equal(target.pathname, '/tomny_test', 'test database must be named tomny_test');
  assert.equal(decodeURIComponent(target.username), 'tomny_test', 'test database user must be tomny_test');
  assert.equal(target.password, '', 'test database URL must not embed a credential');
  const port = Number(target.port);
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535,
    'test database must use an explicit non-privileged local port');
  return value;
}
