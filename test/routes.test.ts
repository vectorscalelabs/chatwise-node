import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chatwise, VERSION } from '@chatwise/node';
import { CALLS } from './support/calls.js';
import { API_KEY, fakeApi, type SentRequest } from './support/fake-api.js';
import { errors, operations, problems, read, successes, type Operation } from './support/spec.js';

/** The operation of the spec a request is for. */
function operationOf({ method, url }: SentRequest): Operation | undefined {
  return operations.find((operation) => operation.method === method &&
    new RegExp(`^${operation.path.replace(/\{\w+\}/g, '[^/]+')}$`).test(url.pathname) &&
    // `/messages/{messageId}` is not `/messages`, whose pattern has fewer parts.
    operation.path.split('/').length === url.pathname.split('/').length);
}

/** A query value as the spec's schema types it. */
const typed = (value: string, type: unknown) => (type === 'integer' ? Number(value) : value);

describe('the client and the spec', () => {
  it('has a method for every operation of the spec, and no other', () => {
    assert.deepEqual(Object.keys(CALLS).sort(), operations.map(({ operationId }) => operationId).sort());
  });

  it('has no public method without an operation', () => {
    const client = new Chatwise({ apiKey: API_KEY });
    const methods = Object.entries(client).flatMap(([name, resource]) =>
      Object.getOwnPropertyNames(Object.getPrototypeOf(resource)).filter((method) => method !== 'constructor').map((method) => `${name}.${method}`));
    assert.deepEqual(Object.keys(client).sort(), [...new Set(Object.values(CALLS).map(({ method }) => method.split('.')[0]))].sort());
    assert.deepEqual(methods.sort(), Object.values(CALLS).map(({ method }) => method).sort());
  });

  for (const operation of operations) {
    const { operationId } = operation;

    for (const { status, schema, example } of successes(operation)) it(`${operationId}: sends what the spec describes and returns the data of a ${status}`, async () => {
      const { client, requests } = fakeApi({ status, body: example });
      const result = await CALLS[operationId]!.call(client);

      assert.equal(problems(schema, example), null, 'the example fits the response');
      assert.deepEqual(result, example.data);

      assert.equal(requests.length, 1);
      const [request] = requests as [SentRequest];
      assert.equal(operationOf(request)?.operationId, operationId);
      assert.equal(request.url.origin, 'https://api.chatwise.so');
      assert.equal(request.headers.Authorization, `Bearer ${API_KEY}`);
      assert.equal(request.headers['User-Agent'], `chatwise-node/${VERSION}`);

      const pathValues = new RegExp(`^${operation.path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`).exec(request.url.pathname)!.groups ?? {};
      for (const parameter of operation.parameters) {
        const value = parameter.in === 'path' ? decodeURIComponent(pathValues[parameter.name]!)
          : parameter.in === 'query' ? request.url.searchParams.get(parameter.name) : request.headers[parameter.name];
        if (value === null || value === undefined) {
          assert.ok(!parameter.required, `${parameter.name} is required`);
        } else {
          assert.equal(problems(parameter.schema, typed(value, parameter.schema.type)), null, `${parameter.name} fits`);
        }
        if (parameter.example !== undefined) assert.equal(value, String(parameter.example), `${parameter.name} is sent`);
      }
      const known = operation.parameters.filter((parameter) => parameter.in === 'query').map(({ name }) => name);
      assert.deepEqual([...request.url.searchParams.keys()].filter((name) => !known.includes(name)), []);

      if (operation.body) {
        assert.equal(problems(operation.body, request.body), null, 'the body fits');
        assert.deepEqual(request.body, operation.bodyExample);
        assert.equal(request.headers['Content-Type'], 'application/json');
      } else {
        assert.equal(request.body, undefined);
        assert.equal(request.headers['Content-Type'], undefined);
      }
    });

    it(`${operationId}: takes a signal`, async () => {
      const { client, requests } = fakeApi({ body: successes(operation)[0]!.example });
      await assert.rejects(CALLS[operationId]!.call(client, { signal: AbortSignal.abort() }), { name: 'RequestAbortedError' });
      assert.equal(requests.length, 0);
    });

    for (const { status: errorStatus, name, body, schema: errorSchema } of errors(operation)) {
      it(`${operationId}: ${errorStatus} ${name} becomes an error with everything the body says`, async () => {
        assert.equal(problems(errorSchema, body), null, 'the example fits the response');
        const { client, requests } = fakeApi({ status: errorStatus, body }, { maxRetries: 0 });
        await assert.rejects(CALLS[operationId]!.call(client), (error: Error & Record<string, unknown>) => {
          assert.equal(error.status, errorStatus);
          assert.ok(error.message.startsWith(body.message), error.message);
          assert.equal(error.code, body.code);
          assert.equal(error.errorId, body.errorId);
          const fields = body.errors ?? (body.field ? [{ path: body.field, message: body.message }] : []);
          assert.deepEqual(error.fieldErrors, fields);
          assert.deepEqual(error.body, body);
          assert.equal(error.method, operation.method);
          assert.equal(error.path, requests[0]!.url.pathname);
          return true;
        });
      });
    }
  }
});

describe('the scopes the docs name', () => {
  const sources = ['conversations', 'messages', 'categories', 'team-members', 'inbox-metrics', 'whatsapp-templates', 'automations', 'webhook-endpoints',
    'webhook-deliveries', 'webhook-event-types']
    .map((name) => [name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), read(`src/resources/${name}.ts`)] as const);
  const readme = read('README.md');

  for (const { operationId, scopes, conditionalScopes } of operations) {
    const { method } = CALLS[operationId] ?? { method: '' };
    const named = [...scopes, ...conditionalScopes.map(({ scope }) => scope)].sort();
    const scopesIn = (text: string) => [...new Set([...text.matchAll(/`([a-z]+:[a-z]+)`/g)].map((match) => match[1]!))].sort();

    it(`${method} has them in its description`, () => {
      const [resource, name] = method.split('.');
      const source = sources.find(([one]) => one === resource)![1];
      const doc = new RegExp(`/\\*\\*((?:(?!\\*/)[\\s\\S])*)\\*/\\s+(?:async )?${name}\\(`).exec(source)?.[1] ?? '';
      assert.deepEqual(scopesIn(/Scope: ([\s\S]*)$/.exec(doc)?.[1] ?? ''), named);
    });

    it(`${method} has them in the README`, () => {
      const row = readme.split('\n').find((line) => line.startsWith('|') && line.includes(`\`${method}(`));
      assert.ok(row, `no row for ${method}`);
      assert.deepEqual(scopesIn(row), named);
    });
  }
});
