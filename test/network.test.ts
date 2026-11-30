import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';
import { inspect } from 'node:util';
import { Chatwise, ChatwiseError, ConnectionError, RequestTimeoutError, type ChatwiseOptions } from '@chatwise/node';
import { API_KEY, thrown } from './support/fake-api.js';

// With a real server and the real fetch.
const servers: { close(): void; closeAllConnections(): void }[] = [];
after(() => servers.forEach((server) => { server.closeAllConnections(); server.close(); }));

async function serve(handle: (request: IncomingMessage, response: ServerResponse) => void, options: ChatwiseOptions = {}) {
  const requests: { method: string | undefined; url: string | undefined; headers: IncomingMessage['headers']; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ method: request.method, url: request.url, headers: request.headers, body });
    handle(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { client: new Chatwise({ apiKey: API_KEY, baseUrl, maxRetries: 0, ...options }), requests, server };
}

const json = (response: ServerResponse, status: number, body: unknown) =>
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

describe('over a real connection', () => {
  it('sends and reads JSON', async () => {
    const { client, requests } = await serve((_request, response) => json(response, 201, { data: { message: 'Message accepted', from: '+1 202-555-0199' } }));
    const result = await client.messages.send({ to: '12025550147', templateId: '123', templateParams: [{ parameter_name: 'name', text: 'Zoë 👋' }] });
    assert.deepEqual(result, { message: 'Message accepted', from: '+1 202-555-0199' });
    const [request] = requests;
    assert.equal(request?.method, 'POST');
    assert.equal(request?.url, '/v1/messages');
    assert.equal(request?.headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(request?.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(request?.body ?? ''), {
      to: '12025550147', templateId: '123', templateParams: [{ parameter_name: 'name', text: 'Zoë 👋' }], channel: 'WHATSAPP',
    });
  });

  it('does not follow a redirect, which would send the key or the message somewhere else', async () => {
    const other = await serve((_request, response) => json(response, 200, { data: {} }));
    const { port } = other.server.address() as AddressInfo;
    for (const status of [301, 302, 303, 307, 308]) {
      const { client } = await serve((_request, response) => response.writeHead(status, { location: `http://127.0.0.1:${port}/` }).end());
      await assert.rejects(client.messages.send({ to: '12025550147', templateId: '1' }), { name: 'APIError', status });
    }
    assert.equal(other.requests.length, 0);
  });

  it('ends a request that takes longer than timeoutMs', async () => {
    const { client, requests } = await serve(() => {}, { timeoutMs: 40 });
    const error = await thrown(client.messages.send({ to: '12025550147', templateId: '1' }));
    assert.ok(error instanceof RequestTimeoutError && error instanceof ConnectionError);
    assert.equal(error.message, 'Chatwise didn\'t answer POST /v1/messages within 40 ms.');
    assert.equal(requests.length, 1);
  });

  it('counts the time the body takes', async () => {
    const { client } = await serve((_request, response) => { response.writeHead(200).write('{"data":'); }, { timeoutMs: 60 });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'RequestTimeoutError' });
  });

  it('takes a timeout per call', async () => {
    const { client } = await serve((_request, response) => setTimeout(() => json(response, 200, { data: [] }), 80), { timeoutMs: 20 });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'RequestTimeoutError' });
    assert.deepEqual(await client.webhookEndpoints.list({ timeoutMs: 5000 }), []);
  });

  it('gives each attempt its own timeout, and retries a read that timed out', async () => {
    let count = 0;
    const { client } = await serve((_request, response) => { if (++count === 2) json(response, 200, { data: [] }); }, { timeoutMs: 100, maxRetries: 1 });
    assert.deepEqual(await client.webhookEndpoints.list(), []);
    assert.equal(count, 2);
  });

  it('still times out when there is a signal too', async () => {
    const { client } = await serve(() => {}, { timeoutMs: 40 });
    await assert.rejects(client.webhookEndpoints.list({ signal: new AbortController().signal }), { name: 'RequestTimeoutError' });
  });

  it('ends with the signal, and closes the connection', async () => {
    const controller = new AbortController();
    let closed: Promise<unknown> | undefined;
    const { client } = await serve((request, _response) => {
      closed = new Promise((resolve) => request.socket.once('close', resolve));
      controller.abort(new Error('Not needed any more'));
    });
    const error = await thrown(client.messages.send({ to: '12025550147', templateId: '1' }, { signal: controller.signal }));
    assert.equal(error.name, 'RequestAbortedError');
    assert.equal((error.cause as Error).message, 'Not needed any more');
    assert.ok(!(error instanceof ConnectionError));
    await closed;
  });

  it('sends nothing when the signal is already aborted', async () => {
    const { client, requests } = await serve((_request, response) => json(response, 200, { data: [] }));
    await assert.rejects(client.webhookEndpoints.list({ signal: AbortSignal.abort() }), { name: 'RequestAbortedError' });
    assert.equal(requests.length, 0);
  });

  it('leaves no listeners on a signal that is used for many calls', async () => {
    const { client } = await serve((_request, response) => json(response, 200, { data: [] }));
    const { signal } = new AbortController();
    let listeners = 0;
    const counted = {
      get aborted() { return signal.aborted; },
      addEventListener: () => { listeners += 1; },
      removeEventListener: () => { listeners -= 1; },
    };
    for (let count = 0; count < 3; count++) await client.webhookEndpoints.list({ signal: counted });
    assert.equal(listeners, 0);
  });

  it('clears every timer, so that the process can end', async (t) => {
    const pending = new Set<unknown>();
    const { setTimeout: set, clearTimeout: clear } = globalThis;
    t.mock.method(globalThis, 'setTimeout', (...args: Parameters<typeof set>) => { const timer = set(...args); if (args[1] === 54_321) pending.add(timer); return timer; });
    t.mock.method(globalThis, 'clearTimeout', (timer: NodeJS.Timeout) => { pending.delete(timer); clear(timer); });
    const broken = { aborted: false, addEventListener: () => { throw new Error('broken'); }, removeEventListener: () => {} };
    for (const [status, signal] of [[200, undefined], [404, undefined], [200, broken]] as const) {
      const { client } = await serve((_request, response) => json(response, status, { data: [] }), { timeoutMs: 54_321 });
      await client.webhookEndpoints.list({ signal }).catch(() => undefined);
    }
    assert.equal(pending.size, 0);
  });

  it('reports a server that is not there', async () => {
    const { client, server } = await serve(() => {});
    await new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
    const error = await thrown(client.webhookEndpoints.list());
    assert.ok(error instanceof ConnectionError && !(error instanceof RequestTimeoutError));
    assert.match(error.message, /^No complete answer from Chatwise to GET \/v1\/webhook-endpoints: .*ECONNREFUSED/);
    assert.match(inspect(error.cause), /ECONNREFUSED/);
  });

  it('reports a connection that breaks', async () => {
    const { client } = await serve((request) => request.socket.destroy());
    await assert.rejects(client.messages.send({ to: '12025550147', templateId: '1' }), { name: 'ConnectionError' });
  });

  it('reports an answer that is cut off', async () => {
    const { client } = await serve((request, response) => {
      response.writeHead(200, { 'content-length': '1000' }).write('{"data":');
      setTimeout(() => request.socket.destroy(), 10);
    });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'ConnectionError' });
  });
});

describe('a fetch that ignores its signal', () => {
  const stuck = () => new Promise<never>(() => {});

  it('cannot outlast the timeout', async () => {
    const client = new Chatwise({ apiKey: API_KEY, fetch: stuck, timeoutMs: 20, maxRetries: 0 });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'RequestTimeoutError' });
  });

  it('cannot outlast the signal', async () => {
    const controller = new AbortController();
    const client = new Chatwise({ apiKey: API_KEY, fetch: stuck });
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(client.webhookEndpoints.list({ signal: controller.signal }), { name: 'RequestAbortedError' });
  });

  it('causes no unhandled rejection when it fails later', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const client = new Chatwise({
      apiKey: API_KEY, timeoutMs: 10, maxRetries: 0,
      fetch: () => new Promise((_, reject) => { setTimeout(() => reject(new Error('late')), 30); }),
    });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'RequestTimeoutError' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    process.off('unhandledRejection', onUnhandled);
    assert.deepEqual(unhandled, []);
  });

  it('is reported when it throws right away', async () => {
    const client = new Chatwise({ apiKey: API_KEY, maxRetries: 0, fetch: () => { throw new Error('broken'); } });
    await assert.rejects(client.webhookEndpoints.list(), { name: 'ConnectionError', message: /broken/ });
  });
});

describe('the API key', () => {
  /** Everything a log could show of a value. */
  function everything(value: unknown): string {
    const seen = new Set<unknown>();
    const parts: string[] = [];
    const walk = (current: unknown) => {
      if (typeof current === 'string') parts.push(current);
      if ((typeof current !== 'object' && typeof current !== 'function') || current === null || seen.has(current)) return;
      seen.add(current);
      for (const key of Reflect.ownKeys(current)) {
        parts.push(String(key));
        try {
          walk((current as Record<PropertyKey, unknown>)[key]);
        } catch {
          // A getter that throws shows nothing.
        }
      }
    };
    walk(value);
    return [...parts, String(value), inspect(value, { depth: 20, showHidden: true, getters: true }), JSON.stringify(value) ?? '',
      (value as Error)?.stack ?? ''].join('\n');
  }
  const hidden = (value: unknown) => assert.ok(!everything(value).includes('madeUpKeyForTests'), everything(value));

  it('is not in a client, its resources or its lists', async () => {
    const { client } = await serve((_request, response) => json(response, 200, { data: [], pagination: { nextCursor: null } }));
    hidden(client);
    for (const resource of Object.values(client)) hidden(resource);
    const list = client.conversations.list();
    hidden(list);
    hidden(await list);
  });

  it('is not in an error when the answer repeats it', async () => {
    for (const body of [{ message: `Bad key ${API_KEY}`, code: API_KEY, errorId: API_KEY, errors: [{ path: API_KEY, message: API_KEY }], data: { deep: [API_KEY] } },
      { message: 'x', object: API_KEY, field: API_KEY }, { [API_KEY]: 1, message: 'x' }, `<html>Authorization: Bearer ${API_KEY}</html>`]) {
      for (const status of [302, 400, 401, 500]) {
        const { client } = await serve((_request, response) =>
          response.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body)));
        const error = await thrown(client.webhookEndpoints.list());
        assert.ok(error instanceof ChatwiseError);
        hidden(error);
      }
    }
  });

  it('is not in an error when the answer repeats it with escapes, or is cut off in it', async () => {
    const escaped = [...API_KEY].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    for (const body of [`{"message":"${escaped}","a":{"${escaped}":["${escaped}"]}}`, `${'x'.repeat(980)}${API_KEY}`]) {
      const { client } = await serve((_request, response) => response.writeHead(400).end(body));
      const error = await thrown(client.webhookEndpoints.list());
      hidden(error);
      assert.ok(!everything(error).includes(API_KEY.slice(0, 14)));
    }
  });

  it('is not in an error when fetch repeats it', async () => {
    class LeakyError extends Error {
      override name = `Leaky ${API_KEY}`;
      code = `E_${API_KEY}`;
      request = { headers: { Authorization: `Bearer ${API_KEY}` } };
    }
    const failure = new LeakyError(`failed with Bearer ${API_KEY}`, { cause: new LeakyError(API_KEY, { cause: `Bearer ${API_KEY}` }) });
    for (const thrownByFetch of [failure, new ChatwiseError(`Bearer ${API_KEY}`), new ConnectionError(API_KEY), new RequestTimeoutError(API_KEY), `Bearer ${API_KEY}`, { headers: { authorization: API_KEY }, message: API_KEY }]) {
      const client = new Chatwise({ apiKey: API_KEY, maxRetries: 0, fetch: () => Promise.reject(thrownByFetch) });
      const error = await thrown(client.webhookEndpoints.list());
      assert.ok(error instanceof ConnectionError);
      hidden(error);
    }
  });

  it('is not in an error when it is used as an id', async () => {
    for (const key of [API_KEY, `${API_KEY}/+ü`.slice(0, -1)]) {
      const client = new Chatwise({ apiKey: key, maxRetries: 0, fetch: async () => new Response('{}', { status: 404 }) });
      hidden(await thrown(client.conversations.get(key)));
      const failing = new Chatwise({ apiKey: key, maxRetries: 0, timeoutMs: 5, fetch: () => new Promise(() => {}) });
      hidden(await thrown(failing.conversations.get(key)));
    }
  });

  it('is not in the error of a client that could not be made', () => {
    for (const options of [{ apiKey: `${API_KEY} x` }, { apiKey: API_KEY, timeoutMs: -1 }, { apiKey: API_KEY, baseUrl: `https://x:${API_KEY}@example.com` },
      { apiKey: API_KEY, baseUrl: `not a url ${API_KEY}` }]) {
      try {
        new Chatwise(options);
        assert.fail('it was made');
      } catch (error) {
        assert.ok(error instanceof ChatwiseError);
        hidden(error);
      }
    }
  });

  it('is logged nowhere', async (t) => {
    const written: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
      t.mock.method(console, method, (...args: unknown[]) => written.push(inspect(args)));
    }
    const { client } = await serve((_request, response) => json(response, 500, {}));
    await thrown(client.webhookEndpoints.list());
    assert.deepEqual(written, []);
  });
});
