import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { errorFields } from '../../src/config/logger.js';

test('structured logs omit credentials and user payloads and retain safe headers for diagnosis', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { logger } from './src/config/logger.js';
    logger.info({ requestId: 'test-request', component: 'http', status: 503,
      authorization: 'test-bearer-value', password: 'test-password-value', body: { arbitrary: 'test-body-value' },
      user: { email: 'test-sensitive@example.test', name: 'unused' }, req: { headers: { 'x-signature': 'test-signature-value' } }
    }, 'Test diagnostic');`
    ],
    { encoding: 'utf8', env: { ...process.env, LOG_LEVEL: 'info' } }
  );
  assert.equal(child.status, 0, child.stderr);
  const parsed = JSON.parse(child.stdout.trim());
  assert.equal(parsed.requestId, 'test-request');
  assert.equal(parsed.status, 503);
  assert.doesNotMatch(
    child.stdout,
    /test-bearer-value|test-password-value|test-body-value|test-sensitive@example\.test|test-signature-value/
  );
  const fields = errorFields(new Error('test-private-error\n    at test-fake-frame'), { stack: true });
  assert.equal(fields.errorName, 'Error');
  assert.doesNotMatch(JSON.stringify(fields), /test-private-error|test-fake-frame/);
  assert.match(fields.stack, /logging\.test\.js/);
});
