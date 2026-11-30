import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Chatwise, ChatwiseError } from '@chatwise/node';
import { API_KEY, fakeApi, thrown } from './support/fake-api.js';

describe('new Chatwise()', () => {
  const before = process.env.CHATWISE_API_KEY;
  beforeEach(() => { delete process.env.CHATWISE_API_KEY; });
  afterEach(() => {
    if (before === undefined) delete process.env.CHATWISE_API_KEY;
    else process.env.CHATWISE_API_KEY = before;
  });

  const authorization = async (options: ConstructorParameters<typeof Chatwise>[0]) => {
    let sent: string | undefined;
    const client = new Chatwise({
      ...options,
      fetch: async (_url, { headers }) => { sent = headers.Authorization; return Response.json({ data: [] }); },
    });
    await client.webhookEndpoints.list();
    return sent;
  };

  it('reads the key from CHATWISE_API_KEY, trimmed', async () => {
    process.env.CHATWISE_API_KEY = `${API_KEY}\n`;
    assert.equal(await authorization({}), `Bearer ${API_KEY}`);
  });

  it('prefers the key it is given', async () => {
    process.env.CHATWISE_API_KEY = 'cw_test_another';
    assert.equal(await authorization({ apiKey: API_KEY }), `Bearer ${API_KEY}`);
  });

  for (const options of [null, 'cw_test_made_up', 42, () => undefined]) {
    it(`refuses ${typeof options} for its options, and does not take the environment's key instead`, (t) => {
      const before = process.env.CHATWISE_API_KEY;
      t.after(() => { if (before === undefined) delete process.env.CHATWISE_API_KEY; else process.env.CHATWISE_API_KEY = before; });
      process.env.CHATWISE_API_KEY = 'cw_test_from_the_environment';
      assert.throws(() => new Chatwise(options as never), (error: Error) =>
        error instanceof ChatwiseError && /^Pass the options as an object/.test(error.message) && !error.message.includes('cw_test'));
    });
  }

  for (const apiKey of [undefined, '', '  ', null, 42]) {
    it(`refuses to start with the key ${JSON.stringify(apiKey)}`, () => {
      assert.throws(() => new Chatwise({ apiKey: apiKey as string }), { name: 'ChatwiseError', message: /CHATWISE_API_KEY/ });
    });
  }

  for (const bad of ['cw_test_a b', 'cw_test_a\nb', 'cw_test_é', 'cw_test_\u0000']) {
    it(`refuses the key ${JSON.stringify(bad)} without repeating it`, async () => {
      const error = await thrown(() => new Chatwise({ apiKey: bad }));
      assert.ok(error instanceof ChatwiseError);
      assert.ok(!`${error.message}${error.stack}`.includes('cw_test_'));
    });
  }

  it('keeps clients apart', async () => {
    const one = fakeApi({ body: { data: [] } }, { apiKey: 'cw_test_one' });
    const two = fakeApi({ body: { data: [] } }, { apiKey: 'cw_test_two' });
    await Promise.all([one.client.webhookEndpoints.list(), two.client.webhookEndpoints.list()]);
    assert.equal(one.requests[0]!.headers.Authorization, 'Bearer cw_test_one');
    assert.equal(two.requests[0]!.headers.Authorization, 'Bearer cw_test_two');
  });

  for (const [baseUrl, url] of [
    ['https://api.example.com', 'https://api.example.com/v1/webhook-endpoints'],
    ['https://api.example.com?', 'https://api.example.com/v1/webhook-endpoints'],
    ['https://api.example.com/#', 'https://api.example.com/v1/webhook-endpoints'],
    ['https://api.example.com/', 'https://api.example.com/v1/webhook-endpoints'],
    ['https://api.example.com/chatwise//', 'https://api.example.com/chatwise/v1/webhook-endpoints'],
    ['http://localhost:3000', 'http://localhost:3000/v1/webhook-endpoints'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000/v1/webhook-endpoints'],
    ['http://[::1]:3000', 'http://[::1]:3000/v1/webhook-endpoints'],
  ] as const) {
    it(`calls ${url} with baseUrl ${baseUrl}`, async () => {
      const { client, requests } = fakeApi({ body: { data: [] } }, { baseUrl });
      await client.webhookEndpoints.list();
      assert.equal(requests[0]!.url.href, url);
    });
  }

  for (const baseUrl of ['http://api.example.com', 'http://localhost.example.com', 'ftp://localhost', 'api.example.com', '',
    'https://user:password@api.example.com', 'https://api.example.com?x=1', 'https://api.example.com#x']) {
    it(`refuses baseUrl "${baseUrl}"`, () => {
      assert.throws(() => new Chatwise({ apiKey: API_KEY, baseUrl }), { name: 'ChatwiseError', message: /^baseUrl/ });
    });
  }

  for (const timeoutMs of [0, -1, 1.5, NaN, Infinity, 2 ** 31]) {
    it(`refuses timeoutMs ${timeoutMs}`, async () => {
      assert.throws(() => new Chatwise({ apiKey: API_KEY, timeoutMs }), { name: 'ChatwiseError', message: /^timeoutMs/ });
      const { client } = fakeApi({ body: { data: [] } });
      await assert.rejects(client.webhookEndpoints.list({ timeoutMs }), { name: 'ChatwiseError', message: /^timeoutMs/ });
    });
  }

  for (const maxRetries of [-1, 0.5, NaN, 11]) {
    it(`refuses maxRetries ${maxRetries}`, async () => {
      assert.throws(() => new Chatwise({ apiKey: API_KEY, maxRetries }), { name: 'ChatwiseError', message: /^maxRetries/ });
      const { client } = fakeApi({ body: { data: [] } });
      await assert.rejects(client.webhookEndpoints.list({ maxRetries }), { name: 'ChatwiseError', message: /^maxRetries/ });
    });
  }

  it('refuses a fetch that is not a function', () => {
    assert.throws(() => new Chatwise({ apiKey: API_KEY, fetch: 'fetch' as never }), { name: 'ChatwiseError', message: /^fetch/ });
  });

  it('uses the global fetch, as it is at the time of the call', async (t) => {
    const client = new Chatwise({ apiKey: API_KEY });
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }));
    assert.deepEqual(await client.webhookEndpoints.list(), []);
    assert.equal(fetch.mock.callCount(), 1);
  });
});

describe('requests', () => {
  it('writes every kind of filter, and leaves out what is undefined', async () => {
    const { client, requests } = fakeApi({ body: { data: [], pagination: { nextCursor: null } } });
    await client.messages.list({
      from: new Date(Date.UTC(2026, 10, 1)), to: '2026-11-02T00:00:00+05:30', limit: 5, q: 'a b&c=d/é', cursor: undefined, channel: 'WHATSAPP',
    });
    assert.equal(requests[0]!.url.search,
      '?from=2026-11-01T00%3A00%3A00.000Z&to=2026-11-02T00%3A00%3A00%2B05%3A30&limit=5&q=a+b%26c%3Dd%2F%C3%A9&channel=WHATSAPP');
    await client.whatsappTemplates.list({ sendable: false });
    assert.equal(requests[1]!.url.search, '?sendable=false');
  });

  it('passes on filters this version does not know', async () => {
    const { client, requests } = fakeApi({ body: { data: [], pagination: { nextCursor: null } } });
    await client.conversations.list({ newFilter: 'yes' } as never);
    assert.equal(requests[0]!.url.search, '?newFilter=yes');
  });

  it('refuses what it cannot write', async () => {
    const { client, requests } = fakeApi({ body: { data: [] } });
    await assert.rejects(async () => client.messages.list({ from: new Date(NaN) }), { name: 'ChatwiseError', message: /^from/ });
    await assert.rejects(async () => client.messages.list({ conversationId: 2 ** 60 as never }), { name: 'ChatwiseError', message: /^conversationId/ });
    await assert.rejects(async () => client.messages.list({ q: ['a'] as never }), { name: 'ChatwiseError', message: /^q / });
    await assert.rejects(client.webhookEndpoints.update('we_1', { accountIds: [1n as never] }), { name: 'ChatwiseError', message: /BigInt/ });
    assert.equal(requests.length, 0);
  });

  it('refuses null for a filter, which left out would answer with everything', async () => {
    const { client, requests } = fakeApi({ body: { data: [], pagination: { nextCursor: null } } });
    const nothing = null as never;
    for (const [name, list] of [
      ['conversationId', () => client.messages.list({ conversationId: nothing })],
      ['direction', () => client.messages.listInConversation('1', { direction: nothing })],
      ['cursor', () => client.conversations.list({ cursor: nothing })],
      ['name', () => client.whatsappTemplates.list({ name: nothing })],
      ['status', () => client.webhookDeliveries.list('we_1', { status: nothing })],
    ] as const) {
      await assert.rejects(async () => list(), { name: 'ChatwiseError', message: new RegExp(`^${name} is null`) });
    }
    assert.equal(requests.length, 0);
    // In a body, null is a value: the API's to judge.
    await client.webhookEndpoints.update('we_1', { accountIds: nothing });
    assert.deepEqual(requests[0]!.body, { accountIds: null });
  });

  it('keeps ids larger than a JavaScript number as they are', async () => {
    const id = '9223372036854775807';
    const { client, requests } = fakeApi({ body: `{"data":{"id":"${id}"}}` });
    assert.equal((await client.conversations.get(id)).id, id);
    assert.equal(requests[0]!.url.pathname, `/v1/conversations/${id}`);
  });

  for (const id of ['', '.', '..', undefined, null, 42, 42n]) {
    it(`refuses the id ${typeof id === 'bigint' ? `${id}n` : JSON.stringify(id)}`, async () => {
      const { client, requests } = fakeApi({ body: { data: {} } });
      await assert.rejects(client.conversations.get(id as string), { name: 'ChatwiseError', message: /^An id/ });
      await assert.rejects(client.messages.get('1', id as string), { name: 'ChatwiseError', message: /^An id/ });
      await assert.rejects(async () => client.webhookDeliveries.list(id as string), { name: 'ChatwiseError', message: /^An id/ });
      assert.equal(requests.length, 0);
    });
  }

  it('refuses an id with half of a character, and a signal that is none', async () => {
    const { client, requests } = fakeApi({ body: { data: {} } });
    await assert.rejects(client.conversations.get('\ud800'), { name: 'ChatwiseError', message: /^An id/ });
    for (const signal of [new AbortController(), null, 'signal', {}]) {
      await assert.rejects(client.conversations.get('1', { signal: signal as never }), { name: 'ChatwiseError', message: /^signal/ });
    }
    assert.equal(requests.length, 0);
  });

  it('takes null for no options', async () => {
    const { client } = fakeApi({ body: { data: {}, pagination: { nextCursor: null } } });
    await client.conversations.get('1', null as never);
    await client.whatsappTemplates.create({} as never, null as never);
    await assert.rejects(client.messages.send(null as never), { name: 'ChatwiseError' });
  });

  it('keeps an id inside its part of the path', async () => {
    const { client, requests } = fakeApi({ body: { data: {} } });
    await client.whatsappTemplates.get('a/../../b?c#d%2e');
    assert.equal(requests[0]!.url.pathname, '/v1/whatsapp/templates/a%2F..%2F..%2Fb%3Fc%23d%252e');
    assert.equal(requests[0]!.url.search, '');
  });

  it('asks for no redirects, and does not follow one', async () => {
    let redirect: unknown;
    const client = new Chatwise({
      apiKey: API_KEY,
      fetch: async (_url, init) => {
        redirect = init.redirect;
        return new Response(null, { status: 307, headers: { location: 'https://elsewhere.example' } });
      },
    });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'APIError', status: 307 });
    assert.equal(redirect, 'manual');
  });

  it('does not change the params it is given', async () => {
    const { client, requests } = fakeApi({ body: { data: { message: 'Message accepted' } } });
    const params = Object.freeze({ to: '12025550147', templateId: '1' });
    await client.messages.send(params);
    assert.deepEqual(requests[0]!.body, { to: '12025550147', templateId: '1', channel: 'WHATSAPP' });
  });

  it('does not send what the API would accept and ignore', async () => {
    const { client, requests } = fakeApi({ body: { data: {} } });
    await assert.rejects(client.messages.send({ to: '12025550147' } as never), { name: 'ChatwiseError', message: /templateId/ });
    await assert.rejects(client.messages.send({ to: '1', templateId: '1', channel: 'INSTAGRAM' } as never), { name: 'ChatwiseError', message: /WHATSAPP/ });
    assert.equal(requests.length, 0);
  });

  it('sends an idempotency key only when there is one', async () => {
    const { client, requests } = fakeApi({ body: { data: {} } });
    await client.whatsappTemplates.create({} as never);
    await client.whatsappTemplates.create({} as never, { idempotencyKey: 'order-ready-v1' });
    assert.ok(!('Idempotency-Key' in requests[0]!.headers));
    assert.equal(requests[1]!.headers['Idempotency-Key'], 'order-ready-v1');
    for (const idempotencyKey of ['', 'a b', 'a\r\nX-Other: 1', 'é']) {
      await assert.rejects(client.whatsappTemplates.create({} as never, { idempotencyKey }), { name: 'ChatwiseError', message: /^idempotencyKey/ });
    }
  });

  for (const body of ['', '<html>', 'null', '[]', '"data"', '{}', '{"data"']) {
    it(`does not take ${JSON.stringify(body)} for an answer, and does not say that nothing was sent`, async () => {
      const { client, requests } = fakeApi({ status: 201, body });
      await assert.rejects(client.messages.send({ to: '12025550147', templateId: '1' }), { name: 'ConnectionError', message: /^Chatwise answered 201/ });
      assert.equal(requests.length, 1);
    });
  }

  it('passes on fields this version does not know', async () => {
    const { client } = fakeApi({ body: { data: { id: '1', channel: 'A_NEW_CHANNEL', newField: { a: 1 } }, meta: 1 } });
    assert.deepEqual(await client.conversations.get('1'), { id: '1', channel: 'A_NEW_CHANNEL', newField: { a: 1 } });
  });
});
