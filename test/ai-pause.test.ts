import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { APIError } from '@chatwise/node';
import { fakeApi, thrown } from './support/fake-api.js';
import { operation, problems, success } from './support/spec.js';

const pause = operation('pauseConversationAi');
const resume = operation('resumeConversationAi');
const paused = { body: success(pause).example };
const resumed = { body: success(resume).example };

describe('the AI pause', () => {
  it('is set for a number of minutes, or with null until someone resumes it, as the body says', async () => {
    for (const minutes of [15, 60, 43_200, null]) {
      const { client, requests } = fakeApi(paused);
      const result = await client.conversations.pauseAi('1234', { minutes });
      assert.deepEqual(result, success(pause).example.data);
      assert.equal(requests.length, 1);
      const [request] = requests as [typeof requests[number]];
      assert.equal(request.method, 'PUT');
      assert.equal(request.url.pathname, '/v1/conversations/1234/ai-pause');
      // null is sent, not left out: without `minutes` the API refuses the request.
      assert.deepEqual(request.body, { minutes });
      assert.equal(problems(pause.body!, request.body), null);
      assert.equal(request.headers['Content-Type'], 'application/json');
    }
  });

  it('is resumed with no body', async () => {
    const { client, requests } = fakeApi(resumed);
    const { conversationId, aiPaused, aiPausedUntil } = await client.conversations.resumeAi('1234');
    assert.deepEqual([conversationId, aiPaused, aiPausedUntil], ['1234', false, null]);
    assert.equal(requests[0]!.method, 'DELETE');
    assert.equal(requests[0]!.url.pathname, '/v1/conversations/1234/ai-pause');
    assert.equal(requests[0]!.body, undefined);
    assert.equal(requests[0]!.headers['Content-Type'], undefined);
  });

  it('leaves the limits of minutes to the API', async () => {
    const refusal = { status: 400, body: { message: 'Validation failed', errors: [{ path: 'body.minutes', message: 'Too small: expected number to be >=15' }] } };
    for (const minutes of [14, 43_201, 1.5]) {
      const { client, requests } = fakeApi(refusal);
      const error = await thrown(client.conversations.pauseAi('1234', { minutes })) as APIError;
      assert.equal(error.name, 'BadRequestError');
      assert.deepEqual(error.fieldErrors, refusal.body.errors);
      assert.deepEqual(requests[0]!.body, { minutes });
    }
  });

  it('refuses an id that would change the path', async () => {
    const { client, requests } = fakeApi(paused);
    for (const id of ['', '.', '..']) {
      await assert.rejects(client.conversations.pauseAi(id, { minutes: 60 }), { name: 'ChatwiseError' });
      await assert.rejects(client.conversations.resumeAi(id), { name: 'ChatwiseError' });
    }
    await client.conversations.resumeAi('12/34');
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.url.pathname, '/v1/conversations/12%2F34/ai-pause');
  });
});
