import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ReplyOwnershipChangedError, type APIError, type Chatwise, type SendReplyOptions, type SendReplyParams } from '@chatwise/node';
import { API_KEY, fakeApi, thrown, withoutWaiting, type Answer } from './support/fake-api.js';
import { errors, operation, problems, success } from './support/spec.js';

const sendReply = operation('sendReply');
const sent: Answer = { status: 201, body: success(sendReply).example };
const media = { url: 'https://example.com/files/invoice-1042.pdf', fileName: 'Invoice 1042.pdf', caption: 'Here is your invoice.' };
const KEY = { idempotencyKey: 'invoice-1042' };
const reply = (client: Chatwise, options: Partial<SendReplyOptions> = {}, params: SendReplyParams = { media }) =>
  client.messages.reply('1234', params, { ...KEY, ...options });

const coded = (status: number, code: string, retryAfter?: string): Answer =>
  ({ status, body: { code, message: code }, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } });
const processing = coded(409, 'MEDIA_PROCESSING', '10');
const busy = coded(503, 'MEDIA_BUSY', '30');
const inProgress = coded(409, 'SEND_IN_PROGRESS', '10');
const unknown = coded(502, 'SEND_OUTCOME_UNKNOWN');
const failed: Answer = { status: 500, body: { message: 'Internal server error' } };
const network = () => Object.assign(new TypeError('fetch failed'), { cause: new Error('read ECONNRESET') });

/** Runs a call that fails, and returns its error. */
async function failure(call: () => Promise<unknown>): Promise<APIError> {
  let error: Error | undefined;
  await withoutWaiting(async () => { error = await thrown(call); });
  return error as APIError;
}

describe('a reply', () => {
  it('sends a text or a file as it is, with its key', async () => {
    for (const params of [{ text: 'Yes, it is available in blue. 👋' }, { media }, { media: { url: media.url } }]) {
      const { client, requests } = fakeApi(sent);
      const { id } = await reply(client, {}, params);
      assert.equal(id, success(sendReply).example.data.id);
      assert.equal(requests.length, 1);
      assert.equal(requests[0]!.url.pathname, '/v1/conversations/1234/messages');
      assert.deepEqual(requests[0]!.body, params);
      assert.equal(problems(sendReply.body!, requests[0]!.body), null);
      assert.equal(requests[0]!.headers['Idempotency-Key'], 'invoice-1042');
      assert.deepEqual(Object.keys(requests[0]!.headers).sort(), ['Accept', 'Authorization', 'Content-Type', 'Idempotency-Key', 'User-Agent']);
    }
  });

  it('answers a repeat with the first message', async () => {
    const { client } = fakeApi({ status: 200, body: sent.body });
    assert.deepEqual(await reply(client), success(sendReply).example.data);
  });

  it('is not sent without a key: "undefined" is one the API takes, and every reply would have it', async () => {
    const pattern = sendReply.parameters.find(({ name }) => name === 'Idempotency-Key')!.schema;
    assert.equal(problems(pattern, 'undefined'), null);
    const { client, requests } = fakeApi(sent);
    for (const options of [undefined, null, {}, 'invoice-1042', ...[undefined, null, 12345678, true, ['invoice-1042'], '', 'invoice 1042', 'invoice\r\nX-Other: 1', 'invoice-é'].map((idempotencyKey) => ({ idempotencyKey }))]) {
      await assert.rejects(client.messages.reply('1234', { text: 'Yes.' }, options as never), { name: 'ChatwiseError', message: /^messages\.reply needs an idempotencyKey/ });
    }
    assert.equal(requests.length, 0);
  });

  it('leaves what a key may be, and what may be sent, to the API', async () => {
    const { client, requests } = fakeApi(sent);
    await reply(client, { idempotencyKey: 'short' }, {} as never);
    assert.equal(requests[0]!.headers['Idempotency-Key'], 'short');
    assert.deepEqual(requests[0]!.body, {});
  });

  for (const mediaTimeoutMs of [-1, 1.5, NaN, Infinity, 2 ** 31, null, '1000']) {
    it(`refuses mediaTimeoutMs ${JSON.stringify(mediaTimeoutMs) ?? String(mediaTimeoutMs)}${mediaTimeoutMs ? ` (${String(mediaTimeoutMs)})` : ''}`, async () => {
      const { client, requests } = fakeApi(sent);
      await assert.rejects(reply(client, { mediaTimeoutMs: mediaTimeoutMs as number }), { name: 'ChatwiseError', message: /^mediaTimeoutMs/ });
      assert.equal(requests.length, 0);
    });
  }
});

describe('a reply is repeated', () => {
  const REPEATED = new Set(['SEND_IN_PROGRESS', 'MEDIA_PROCESSING', 'MEDIA_BUSY', 'RATE_LIMITED', 'REPLY_RATE_LIMITED', 'REPLY_SERVER_ERROR']);

  it('after these of the spec\'s errors, and no other', () => {
    const names = errors(sendReply).map(({ name }) => name);
    assert.ok(names.length > 20 && names.includes('SEND_OUTCOME_UNKNOWN'));
    assert.deepEqual([...REPEATED].filter((name) => !names.includes(name)), []);
  });

  for (const { status, name, body } of errors(sendReply)) {
    it(`${REPEATED.has(name) ? '' : 'not '}after ${name}`, async () => {
      const { client, requests } = fakeApi([{ status, body }, sent]);
      if (!REPEATED.has(name)) assert.deepEqual((await failure(() => reply(client))).body, body);
      else await withoutWaiting(() => reply(client));
      assert.equal(requests.length, REPEATED.has(name) ? 2 : 1);
      for (const request of requests) assert.deepEqual(request, requests[0], 'a repeat is the same request');
    });
  }

  it('with the same key and content, however often and whatever came between', async () => {
    const { client, requests } = fakeApi([network(), processing, failed, busy, { status: 200, body: '' }, { status: 504, body: '' }, processing, inProgress, coded(429, 'RATE_LIMITED', '60'), sent]);
    await withoutWaiting(() => reply(client));
    assert.equal(requests.length, 10);
    for (const request of requests) assert.deepEqual(request, requests[0]);
  });

  it('with the content it was called with, also if that is changed meanwhile', async () => {
    const params = { media: { ...media } };
    const { client, requests } = fakeApi([() => { params.media.url = 'https://example.com/another.pdf'; return processing; }, sent]);
    await withoutWaiting(() => reply(client, {}, params));
    assert.deepEqual(requests.map(({ body }) => body), [{ media }, { media }]);
  });

  it('after a timeout, with the same key', async () => {
    let attempts = 0;
    const { client, requests } = fakeApi(() => {
      attempts += 1;
      return attempts === 1 ? new Promise<Answer>(() => undefined) : sent;
    });
    await reply(client, { timeoutMs: 20 });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1], requests[0]);
  });

  it('never after SEND_OUTCOME_UNKNOWN, also when it follows a failure', async () => {
    for (const before of [[], [network()], [processing], [inProgress], [failed]]) {
      const { client, requests } = fakeApi([...before, unknown, sent]);
      const error = await failure(() => reply(client, { maxRetries: 10 }));
      assert.equal(error.name, 'ServerError');
      assert.equal(error.code, 'SEND_OUTCOME_UNKNOWN');
      assert.equal(requests.length, before.length + 1);
    }
  });

  it('at most maxRetries times after failures, with the last error', async () => {
    for (const [maxRetries, expected] of [[0, 1], [1, 2], [undefined, 3], [5, 6]] as const) {
      for (const answer of [failed, inProgress, network()]) {
        const { client, requests } = fakeApi(answer);
        await failure(() => reply(client, { maxRetries }));
        assert.equal(requests.length, expected);
      }
    }
  });

  it('as long after SEND_IN_PROGRESS as Retry-After says, and at most a second longer', async () => {
    const { client } = fakeApi([inProgress, sent]);
    const [wait] = await withoutWaiting(() => reply(client)) as [number];
    assert.ok(wait >= 10_000 && wait <= 11_000, String(wait));
  });

  it('not after a 409 or 422 without a code it knows', async () => {
    for (const answer of [coded(409, 'SOMETHING_NEW', '1'), coded(422, 'SEND_IN_PROGRESS', '1'), { status: 409, body: { message: 'No' } }]) {
      const { client, requests } = fakeApi([answer, sent]);
      await failure(() => reply(client));
      assert.equal(requests.length, 1);
    }
  });

  it('not after REPLY_OWNERSHIP_CHANGED, which the API no longer sends, and which is still a ReplyOwnershipChangedError', async () => {
    const { client, requests } = fakeApi([coded(409, 'REPLY_OWNERSHIP_CHANGED'), sent]);
    const error = await failure(() => reply(client, { maxRetries: 2 }));
    assert.ok(error instanceof ReplyOwnershipChangedError, String(error));
    assert.equal(requests.length, 1);
  });

  it('after a 5xx with a code this version does not know', async () => {
    const { client, requests } = fakeApi([coded(503, 'SOMETHING_NEW'), sent]);
    await withoutWaiting(() => reply(client));
    assert.equal(requests.length, 2);
  });
});

describe('a file that takes longer', () => {
  it('is waited for without counting as retries', async () => {
    const { client, requests } = fakeApi([...Array<Answer>(20).fill(processing), ...Array<Answer>(5).fill(busy), sent]);
    const waits = await withoutWaiting(() => reply(client, { maxRetries: 1 }));
    assert.equal(requests.length, 26);
    waits.forEach((wait, index) => {
      const asked = index < 20 ? 10_000 : 30_000;
      assert.ok(wait >= asked && wait <= asked + 1000, `${wait}`);
    });
  });

  it('is waited for at most ten minutes, and then the call fails with the last answer', async () => {
    for (const [answer, name, seconds] of [[processing, 'ConflictError', 10], [busy, 'ServerError', 30]] as const) {
      const { client, requests } = fakeApi(answer);
      let error: APIError | undefined;
      const waits = await withoutWaiting(async () => { error = await thrown(reply(client)) as APIError; });
      const total = waits.reduce((sum, wait) => sum + wait, 0);
      assert.equal(error!.name, name);
      assert.equal(error!.retryAfterMs, seconds * 1000);
      assert.ok(total <= 600_000 && total > 600_000 - (seconds + 1) * 1000, String(total));
      assert.equal(requests.length, waits.length + 1);
    }
  });

  it('is waited for as long as mediaTimeoutMs says', async () => {
    for (const [options, client, expected] of [
      // A wait is 10 to 11 seconds.
      [{ mediaTimeoutMs: 0 }, {}, 1], [{ mediaTimeoutMs: 9999 }, {}, 1], [{ mediaTimeoutMs: 15_000 }, {}, 2], [{ mediaTimeoutMs: 36_000 }, {}, 4],
      // With maxRetries: 0 a call makes one request, unless it asks to wait.
      [{ maxRetries: 0 }, {}, 1], [{}, { maxRetries: 0 }, 1], [{ maxRetries: 0, mediaTimeoutMs: 15_000 }, {}, 2],
      [{ mediaTimeoutMs: 15_000 }, { maxRetries: 0 }, 2],
    ] as const) {
      const api = fakeApi([...Array<Answer>(expected).fill(processing), sent], client);
      const { status, code } = await failure(() => reply(api.client, options));
      assert.deepEqual([status, code], [409, 'MEDIA_PROCESSING']);
      assert.equal(api.requests.length, expected);
    }
  });

  it('can take longer than ten minutes if the call says so', async () => {
    const { client, requests } = fakeApi([...Array<Answer>(100).fill(processing), sent]);
    await withoutWaiting(() => reply(client, { mediaTimeoutMs: 1_800_000 }));
    assert.equal(requests.length, 101);
  });

  it('starts the count of failures again', async () => {
    const rounds = Array.from({ length: 5 }, () => [failed, network(), processing]).flat();
    const { client, requests } = fakeApi([...rounds, sent]);
    await withoutWaiting(() => reply(client));
    assert.equal(requests.length, 16);

    const inARow = fakeApi([processing, failed, network(), failed, sent]);
    assert.equal((await failure(() => reply(inARow.client))).status, 500);
    assert.equal(inARow.requests.length, 4);
  });

  it('is asked for every ten seconds if the answer does not say when', async () => {
    for (const answer of [coded(409, 'MEDIA_PROCESSING'), coded(503, 'MEDIA_BUSY', 'soon')]) {
      const { client } = fakeApi([answer, answer, sent]);
      const waits = await withoutWaiting(() => reply(client));
      assert.equal(waits.length, 2);
      for (const wait of waits) assert.ok(wait >= 10_000 && wait <= 11_000, String(wait));
    }
  });

  it('is asked for once a second at most', async () => {
    for (const retryAfter of ['0', '0.5', new Date(0).toUTCString()]) {
      const { client, requests } = fakeApi(coded(409, 'MEDIA_PROCESSING', retryAfter));
      let error: APIError | undefined;
      const waits = await withoutWaiting(async () => { error = await thrown(reply(client, { mediaTimeoutMs: 20_000 })) as APIError; });
      assert.equal(error!.code, 'MEDIA_PROCESSING');
      for (const wait of waits) assert.ok(wait >= 1000 && wait <= 2000, String(wait));
      assert.ok(requests.length <= 21, String(requests.length));
    }
  });

  it('is waited for as long when the time of day is set back meanwhile', async (t) => {
    const { client, requests } = fakeApi(processing);
    const { now } = Date;
    let passed = 0;
    t.mock.method(Date, 'now', () => now() - 3_600_000 * (passed += 1));
    assert.equal((await failure(() => reply(client))).code, 'MEDIA_PROCESSING');
    assert.ok(requests.length <= 61, String(requests.length));
  });

  it('is not waited for when the answer asks for minutes', async () => {
    const { client, requests } = fakeApi([coded(503, 'MEDIA_BUSY', '91'), sent]);
    assert.equal((await failure(() => reply(client))).retryAfterMs, 91_000);
    assert.equal(requests.length, 1);
  });

  it('is not waited for once the signal aborts', async () => {
    const controller = new AbortController();
    const { client, requests } = fakeApi(processing);
    setTimeout(() => controller.abort(new Error('Shutting down')), 20);
    const error = await thrown(reply(client, { signal: controller.signal }));
    assert.equal(error.name, 'RequestAbortedError');
    assert.equal(requests.length, 1);
  });

  it('is a matter of replies only', async () => {
    for (const answer of [processing, inProgress, busy]) {
      for (const call of [
        (client: Chatwise) => client.messages.send({ to: '12025550147', templateId: '1' }),
        (client: Chatwise) => client.whatsappTemplates.send({ phoneNumber: '12025550147', templateName: 'order_ready' }),
        (client: Chatwise) => client.whatsappTemplates.create({} as never, KEY),
        (client: Chatwise) => client.webhookDeliveries.redeliver('wd_1'),
      ]) {
        const { client, requests } = fakeApi([answer, { body: { data: {} } }]);
        await failure(() => call(client));
        assert.equal(requests.length, 1);
      }
    }
    for (const answer of [processing, inProgress]) {
      const { client, requests } = fakeApi([answer, { body: { data: [] } }]);
      await failure(() => client.messages.listFiles('1234', '5678'));
      assert.equal(requests.length, 1);
    }
  });
});

describe('a message\'s files', () => {
  const operationId = 'listMessageFiles';

  it('are an array, also when there are none', async () => {
    const { client } = fakeApi([{ body: success(operation(operationId)).example }, { body: { data: [] } }]);
    const [file] = await client.messages.listFiles('1234', '5678');
    assert.equal(file!.name, 'invoice.pdf');
    assert.deepEqual(await client.messages.listFiles('1234', '5678'), []);
  });

  it('are asked for again when the storage is busy, as Retry-After says', async () => {
    const { client, requests } = fakeApi([coded(503, 'FILE_STORAGE_UNAVAILABLE', '5'), { body: { data: [] } }]);
    const [wait] = await withoutWaiting(() => client.messages.listFiles('1234', '5678')) as [number];
    assert.ok(wait >= 5000 && wait <= 6000, String(wait));
    assert.equal(requests.length, 2);
  });

  it('keep their links as they are', async () => {
    const example = structuredClone(success(operation(operationId)).example);
    const url = 'https://files.example.com/a%20b.pdf?X-Amz-Expires=300&X-Amz-Signature=0a1b%2F2c';
    example.data[0].url = url;
    const { client, requests } = fakeApi({ body: example });
    assert.equal((await client.messages.listFiles('1234', '5678'))[0]!.url, url);
    assert.equal(requests[0]!.url.pathname, '/v1/conversations/1234/messages/5678/files');
    assert.equal(requests[0]!.headers.Authorization, `Bearer ${API_KEY}`);
  });
});
