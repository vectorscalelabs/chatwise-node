import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chatwise, RateLimitError, type RequestOptions } from '@chatwise/node';
import { CALLS } from './support/calls.js';
import { fakeApi, thrown, withoutWaiting, type Answer } from './support/fake-api.js';
import { operation as operationOf, operations, success } from './support/spec.js';

const networkFailure = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
const limited = (seconds?: string): Answer => ({ status: 429, body: { message: 'API key rate limit exceeded' }, headers: seconds === undefined ? {} : { 'retry-after': seconds } });

const FAILURES: Record<string, () => Answer | Error> = {
  'a network error': networkFailure,
  500: () => ({ status: 500, body: { message: 'Internal server error' } }),
  502: () => ({ status: 502, body: 'Bad gateway' }),
  503: () => ({ status: 503, body: { message: 'Busy' } }),
  504: () => ({ status: 504, body: '' }),
};

/** Reads, and the routes that take an idempotency key. */
const safe = (operationId: string, method: string) => method === 'GET' || operationOf(operationId).parameters.some(({ name }) => name === 'Idempotency-Key');

describe('retries', () => {
  for (const operation of operations) {
    const { operationId, method } = operation;
    const { call } = CALLS[operationId] ?? { call: () => Promise.reject(new Error('not in CALLS')) };
    const good: Answer = { body: success(operation).example };

    for (const [name, failure] of Object.entries(FAILURES)) {
      it(`${operationId} is ${safe(operationId, method) ? '' : 'not '}retried after ${name}`, async () => {
        const { client, requests } = fakeApi([failure(), good]);
        await withoutWaiting(async () => {
          if (safe(operationId, method)) await call(client);
          else assert.match((await thrown(call(client))).name, /^(ServerError|ConnectionError)$/);
        });
        assert.equal(requests.length, safe(operationId, method) ? 2 : 1);
        for (const request of requests) assert.deepEqual(request, requests[0], 'a retry is the same request');
      });
    }

    it(`${operationId} is retried after a 429`, async () => {
      const { client, requests } = fakeApi([limited('1'), good]);
      await withoutWaiting(() => call(client));
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[1], requests[0]);
    });

    for (const status of [400, 401, 402, 403, 404, 409, 413, 418, 422, 302]) {
      it(`${operationId} is not retried after a ${status}`, async () => {
        const { client, requests } = fakeApi([{ status, body: { message: 'No' } }, good]);
        await withoutWaiting(() => thrown(call(client)));
        assert.equal(requests.length, 1);
      });
    }

    for (const body of ['', '{"data":{"id":', '<html>']) {
      it(`${operationId} is ${safe(operationId, method) ? '' : 'not '}retried after a success with the body ${JSON.stringify(body)}`, async () => {
        const { client, requests } = fakeApi([{ body }, good]);
        await withoutWaiting(async () => {
          if (safe(operationId, method)) await call(client);
          else assert.equal((await thrown(call(client))).name, 'ConnectionError');
        });
        assert.equal(requests.length, safe(operationId, method) ? 2 : 1);
      });
    }
  }

  for (const [status, code] of [[502, 'TEMPLATE_SUBMISSION_UNCONFIRMED'], [502, 'WHATSAPP_LOOKUP_FAILED'], [503, 'WHATSAPP_RATE_LIMITED']] as const) {
    it(`creating a template is not retried after ${code}, which would hide it`, async () => {
      const { client, requests } = fakeApi([{ status, body: { code, message: 'Later' } }, { status: 409, body: { code: 'TEMPLATE_SUBMISSION_IN_PROGRESS', message: 'Wait' } }]);
      const error = await thrown(client.whatsappTemplates.create({} as never, { idempotencyKey: 'a' }));
      assert.equal((error as Error & { code: string }).code, code);
      assert.equal(requests.length, 1);
    });
  }

  it('a send is not retried because fetch throws this package\'s error for a 429', async () => {
    let sends = 0;
    const client = new Chatwise({
      apiKey: 'cw_test_made_up',
      fetch: async () => { sends += 1; throw new RateLimitError({ status: 429, method: 'POST', path: '/', body: {}, retryAfterMs: 0 }); },
    });
    assert.equal((await thrown(client.messages.send({ to: '12025550147', templateId: '1' }))).name, 'ConnectionError');
    assert.equal(sends, 1);
  });

  it('a send is not retried when a 429 is followed by a failure', async () => {
    const { client, requests } = fakeApi([limited('0'), networkFailure(), { body: { data: { message: 'Message accepted' } } }]);
    await withoutWaiting(async () => {
      assert.equal((await thrown(client.messages.send({ to: '12025550147', templateId: '1' }))).name, 'ConnectionError');
    });
    assert.equal(requests.length, 2);
  });

  it('a send is not retried when the connection breaks while its answer is read', async () => {
    let sends = 0;
    const client = fakeClientReading(() => {
      sends += 1;
      return { status: 201, headers: new Headers(), text: () => Promise.reject(networkFailure()) };
    });
    assert.equal((await thrown(client.whatsappTemplates.send({ phoneNumber: '12025550147', templateName: 'order_ready' }))).name, 'ConnectionError');
    assert.equal(sends, 1);
  });

  it('a read is retried when the connection breaks while its answer is read', async () => {
    let reads = 0;
    const client = fakeClientReading(() => {
      reads += 1;
      return { status: 200, headers: new Headers(), text: async () => { if (reads === 1) throw networkFailure(); return '{"data":[]}'; } };
    });
    await withoutWaiting(() => client.webhookEndpoints.list());
    assert.equal(reads, 2);
  });

  it('stop after maxRetries, with the last error', async () => {
    for (const [options, perCall, expected] of [
      [{}, undefined, 3], [{ maxRetries: 0 }, undefined, 1], [{ maxRetries: 4 }, undefined, 5],
      [{ maxRetries: 4 }, { maxRetries: 1 }, 2], [{ maxRetries: 0 }, { maxRetries: 2 }, 3],
    ] as [object, RequestOptions | undefined, number][]) {
      const { client, requests } = fakeApi({ status: 500, body: {} }, options);
      await withoutWaiting(async () => assert.equal((await thrown(client.webhookEndpoints.list(perCall))).name, 'ServerError'));
      assert.equal(requests.length, expected);
    }
  });

  it('waits grow, and are not the same for every caller', async () => {
    const { client } = fakeApi({ status: 500, body: {} }, { maxRetries: 7 });
    const waits = await withoutWaiting(() => thrown(client.webhookEndpoints.list()));
    assert.equal(waits.length, 7);
    waits.forEach((wait, index) => {
      const most = Math.min(8000, 500 * 2 ** index);
      assert.ok(wait >= most * 0.75 && wait <= most, `${wait} of ${most}`);
    });
  });

  it('wait as long as Retry-After says, and at most a second longer', async () => {
    for (const [answer, seconds] of [[limited('60'), 60], [limited('0'), 0], [{ status: 503, body: {}, headers: { 'retry-after': '3' } }, 3]] as const) {
      const { client } = fakeApi([answer, { body: { data: [] } }]);
      const waits = await withoutWaiting(() => client.webhookEndpoints.list(), 59_999);
      const wait = waits.find((ms) => ms !== 60_000)!;
      assert.ok(wait >= seconds * 1000 && wait <= seconds * 1000 + 1000, `${wait}`);
    }
  });

  it('do not wait for minutes: the call fails instead, and says how long to wait', async () => {
    for (const seconds of ['90.1', '9999999999', '9'.repeat(400)]) {
      const long = fakeApi([limited(seconds), { body: { data: [] } }]);
      await assert.rejects(long.client.webhookEndpoints.list(), { name: 'RateLimitError' });
      assert.equal(long.requests.length, 1, seconds);
    }
    const { client, requests } = fakeApi([limited('91'), { body: { data: [] } }]);
    const error = await thrown(client.webhookEndpoints.list());
    assert.equal((error as Error & { retryAfterMs: number }).retryAfterMs, 91_000);
    assert.equal(requests.length, 1);
  });

  it('end when the signal aborts during a wait', async () => {
    const controller = new AbortController();
    const { client, requests } = fakeApi(limited('60'));
    const started = Date.now();
    setTimeout(() => controller.abort(new Error('Shutting down')), 20);
    const error = await thrown(client.messages.send({ to: '12025550147', templateId: '1' }, { signal: controller.signal }));
    assert.equal(error.name, 'RequestAbortedError');
    assert.equal((error.cause as Error).message, 'Shutting down');
    assert.equal(requests.length, 1);
    assert.ok(Date.now() - started < 5000);
  });

  it('wait in real time too', async () => {
    const { client } = fakeApi([{ status: 500, body: {} }, { body: { data: [] } }]);
    const started = Date.now();
    await client.webhookEndpoints.list();
    assert.ok(Date.now() - started >= 370);
  });
});

function fakeClientReading(respond: () => { status: number; headers: Headers; text(): Promise<string> }) {
  return new Chatwise({ apiKey: 'cw_test_made_up', fetch: async () => respond() });
}
