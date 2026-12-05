import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as sdk from '@chatwise/node';
import { fakeApi, thrown } from './support/fake-api.js';

async function errorFor(status: number, body: unknown, headers: Record<string, string> = {}) {
  const { client } = fakeApi({ status, body, headers }, { maxRetries: 0 });
  return await thrown(client.conversations.get('1')) as sdk.APIError;
}

describe('API errors', () => {
  for (const [status, name] of [
    [400, 'BadRequestError'], [401, 'AuthenticationError'], [402, 'PaymentRequiredError'], [403, 'PermissionDeniedError'],
    [404, 'NotFoundError'], [409, 'ConflictError'], [413, 'PayloadTooLargeError'], [422, 'UnprocessableEntityError'], [429, 'RateLimitError'],
    [500, 'ServerError'], [502, 'ServerError'], [503, 'ServerError'], [504, 'ServerError'], [599, 'ServerError'],
    [418, 'APIError'], [405, 'APIError'], [300, 'APIError'],
  ] as const) {
    it(`${status} is a ${name}`, async () => {
      const error = await errorFor(status, { message: 'No.' });
      assert.equal(error.name, name);
      assert.ok(error instanceof sdk[name]);
      assert.ok(error instanceof sdk.APIError && error instanceof sdk.ChatwiseError && error instanceof Error);
      assert.equal(error.status, status);
      assert.equal(error.message, 'No.');
      assert.equal(String(error), `${name}: No.`);
    });
  }

  it('the deprecated ReplyOwnershipChangedError is still exported, and is still a ConflictError for the code the API no longer sends', async () => {
    const error = await errorFor(409, { code: 'REPLY_OWNERSHIP_CHANGED', message: 'A native AI agent is answering this conversation.' });
    assert.ok(error instanceof sdk.ReplyOwnershipChangedError);
    assert.ok(error instanceof sdk.ConflictError, 'code that checks ConflictError keeps working');
    assert.equal(error.name, 'ReplyOwnershipChangedError');
    assert.equal(error.code, 'REPLY_OWNERSHIP_CHANGED');
    const other = await errorFor(409, { code: 'REPLY_WINDOW_CLOSED', message: 'Closed.' });
    assert.ok(!(other instanceof sdk.ReplyOwnershipChangedError));
    assert.equal(other.name, 'ConflictError');
    // Only a 409 whose body says so: any other body stays a ConflictError, and the code on another status isn't it.
    for (const body of ['REPLY_OWNERSHIP_CHANGED', null, [], { message: 'No code.' }, { code: 'reply_ownership_changed' }]) {
      const plain = await errorFor(409, body);
      assert.equal(plain.name, 'ConflictError', JSON.stringify(body));
    }
    assert.equal((await errorFor(422, { code: 'REPLY_OWNERSHIP_CHANGED', message: 'No.' })).name, 'UnprocessableEntityError');
  });

  it('a key whose creator may not pause the AI is a PermissionDeniedError with its code', async () => {
    const body = { code: 'AI_PAUSE_NOT_PERMITTED', message: 'The person who created this API key is no longer an admin or owner of the workspace.' };
    const { client } = fakeApi({ status: 403, body }, { maxRetries: 0 });
    for (const call of [client.conversations.pauseAi('1234', { minutes: 60 }), client.conversations.resumeAi('1234')]) {
      const error = await thrown(call) as sdk.APIError;
      assert.ok(error instanceof sdk.PermissionDeniedError, String(error));
      assert.equal(error.code, 'AI_PAUSE_NOT_PERMITTED');
      assert.equal(error.message, body.message);
    }
  });

  it('list the fields that were wrong in the message', async () => {
    const error = await errorFor(400, { message: 'Validation failed', errors: [{ path: 'body.name', message: 'Required' }, { path: 'body.url', message: 'Invalid url' }] });
    assert.equal(error.message, 'Validation failed (body.name: Required; body.url: Invalid url)');
    assert.deepEqual(error.fieldErrors, [{ path: 'body.name', message: 'Required' }, { path: 'body.url', message: 'Invalid url' }]);
  });

  for (const [value, expected] of [['60', 60_000], ['0', 0], [' 5 ', 5000], ['1.5', 1500], ['0.0004', 1], ['9999999999', 9_999_999_999_000], ['9'.repeat(400), Number.MAX_SAFE_INTEGER],
    ['soon', undefined], ['-1', undefined], ['', undefined], ['1.', undefined], ['.5', undefined], ['1e3', undefined], ['5, 5', undefined], ['0x10', undefined]] as const) {
    it(`read Retry-After: ${value.slice(0, 20)}`, async () => {
      assert.equal((await errorFor(429, {}, { 'retry-after': value })).retryAfterMs, expected);
    });
  }

  it('read a Retry-After that is a date', async () => {
    const { retryAfterMs } = await errorFor(503, {}, { 'retry-after': new Date(Date.now() + 10_000).toUTCString() });
    assert.ok(retryAfterMs! > 8000 && retryAfterMs! <= 10_000, String(retryAfterMs));
    assert.equal((await errorFor(503, {}, { 'retry-after': new Date(0).toUTCString() })).retryAfterMs, 0);
  });

  for (const body of ['', '<html>Bad gateway</html>', 'null', '[]', '"text"', '{"message":7}', '{"errors":[null,{"path":1}]}', '{"errors":"x","code":{}}']) {
    it(`have a message when the body is ${JSON.stringify(body)}`, async () => {
      const error = await errorFor(502, body);
      assert.equal(error.name, 'ServerError');
      assert.equal(error.message, 'Chatwise answered 502 to GET /v1/conversations/1');
      assert.deepEqual([...error.fieldErrors], []);
      assert.equal(error.code, undefined);
    });
  }

  it('keep only the start of a long body that is not JSON', async () => {
    assert.equal((await errorFor(500, 'x'.repeat(100_000))).body, 'x'.repeat(1000));
  });

  it('leave the query, which can hold what was searched for, out of the path', async () => {
    const { client } = fakeApi({ status: 400, body: {} });
    const error = await thrown(client.messages.list({ q: 'private words' }).then()) as sdk.APIError;
    assert.equal(error.path, '/v1/messages');
    assert.ok(!error.message.includes('private'));
  });
});
