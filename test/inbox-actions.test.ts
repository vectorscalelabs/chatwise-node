import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { APIError, Chatwise } from '@chatwise/node';
import { fakeApi, thrown, withoutWaiting, type Answer, type SentRequest } from './support/fake-api.js';
import { errors, operation, problems, success } from './support/spec.js';

const answer = (operationId: string): Answer => ({ body: success(operation(operationId)).example });
const data = (operationId: string): unknown => success(operation(operationId)).example.data;

/** The one request a call made. */
function only(requests: SentRequest[]): SentRequest {
  assert.equal(requests.length, 1);
  return requests[0]!;
}

describe('a conversation', () => {
  it('is resolved or reopened, with the latest message seen, null for none, or without it', async () => {
    const setStatus = operation('setConversationStatus');
    for (const params of [
      { status: 'resolved' }, { status: 'open' }, { status: 'resolved', expectedLatestMessageId: '5680' }, { status: 'resolved', expectedLatestMessageId: null },
    ] as const) {
      const { client, requests } = fakeApi(answer('setConversationStatus'));
      assert.deepEqual(await client.conversations.setStatus('1234', params), data('setConversationStatus'));
      const request = only(requests);
      assert.equal(request.method, 'PUT');
      assert.equal(request.url.pathname, '/v1/conversations/1234/status');
      // null is sent, not left out: it says that no message was seen.
      assert.deepEqual(request.body, params);
      assert.equal(problems(setStatus.body!, request.body), null);
      assert.equal(request.headers['Content-Type'], 'application/json');
    }
  });

  it('is assigned to a member', async () => {
    const { client, requests } = fakeApi(answer('assignConversation'));
    const { assignee } = await client.conversations.assign('1234', { assigneeId: '77' });
    assert.deepEqual(assignee, { id: '77', name: 'Sam Example' });
    const request = only(requests);
    assert.equal(request.method, 'PUT');
    assert.equal(request.url.pathname, '/v1/conversations/1234/assignee');
    assert.deepEqual(request.body, { assigneeId: '77' });
  });

  it('is marked read up to the latest message with an empty body, which the route needs, or up to one', async () => {
    const markRead = operation('markConversationRead');
    for (const [params, sent] of [[undefined, {}], [{}, {}], [{ throughMessageId: '5678' }, { throughMessageId: '5678' }]] as const) {
      const { client, requests } = fakeApi(answer('markConversationRead'));
      assert.deepEqual(await client.conversations.markRead('1234', params), data('markConversationRead'));
      const request = only(requests);
      assert.equal(request.method, 'POST');
      assert.equal(request.url.pathname, '/v1/conversations/1234/read');
      assert.deepEqual(request.body, sent);
      assert.equal(problems(markRead.body!, request.body), null);
      assert.equal(request.headers['Content-Type'], 'application/json');
    }
  });

  it('has its customer and its shared context read with no body', async () => {
    for (const [operationId, call, suffix] of [
      ['getConversationCustomer', (client: Chatwise) => client.conversations.getCustomer('1234'), 'customer'],
      ['getConversationContext', (client: Chatwise) => client.conversations.getContext('1234'), 'context'],
    ] as const) {
      const { client, requests } = fakeApi(answer(operationId));
      assert.deepEqual(await call(client), data(operationId));
      const request = only(requests);
      assert.equal(request.method, 'GET');
      assert.equal(request.url.pathname, `/v1/conversations/1234/${suffix}`);
      assert.equal(request.body, undefined);
      assert.equal(request.headers['Content-Type'], undefined);
    }
  });

  it('has its shared context replaced, or cleared with null', async () => {
    const update = operation('updateConversationContext');
    for (const params of [{ text: 'Order 1042, wants the blue one.', expectedRevision: 3 }, { text: null, expectedRevision: 0 }]) {
      const { client, requests } = fakeApi(answer('updateConversationContext'));
      await client.conversations.updateContext('1234', params);
      const request = only(requests);
      assert.equal(request.method, 'PUT');
      assert.equal(request.url.pathname, '/v1/conversations/1234/context');
      assert.deepEqual(request.body, params);
      assert.equal(problems(update.body!, request.body), null);
    }
  });

  it('refuses an id that would change the path, and encodes others', async () => {
    const { client, requests } = fakeApi({ body: { data: {} } });
    for (const id of ['', '.', '..']) {
      for (const call of [
        () => client.conversations.getCustomer(id), () => client.conversations.setStatus(id, { status: 'open' }), () => client.conversations.assign(id, { assigneeId: '77' }),
        () => client.conversations.markRead(id), () => client.conversations.getContext(id), () => client.conversations.updateContext(id, { text: null, expectedRevision: 0 }),
        () => client.messages.react(id, '5678', { emoji: '👍' }, { idempotencyKey: 'react-5678-1' }), () => client.messages.react('1234', id, { emoji: '👍' }, { idempotencyKey: 'react-5678-1' }),
      ]) {
        await assert.rejects(call(), { name: 'ChatwiseError' });
      }
    }
    assert.equal(requests.length, 0);
    await client.conversations.markRead('12/34');
    assert.equal(requests[0]!.url.pathname, '/v1/conversations/12%2F34/read');
  });
});

describe('a reaction', () => {
  const react = operation('reactToMessage');
  const KEY = { idempotencyKey: 'react-5678-1' };
  const reacted: Answer = answer('reactToMessage');
  const coded = (status: number, code: string): Answer => ({ status, body: { code, message: code } });

  it('is set, or removed with an empty emoji, with its key', async () => {
    for (const emoji of ['👍', '']) {
      const { client, requests } = fakeApi(reacted);
      assert.deepEqual(await client.messages.react('1234', '5678', { emoji }, KEY), data('reactToMessage'));
      const request = only(requests);
      assert.equal(request.method, 'PUT');
      assert.equal(request.url.pathname, '/v1/conversations/1234/messages/5678/reaction');
      assert.deepEqual(request.body, { emoji });
      assert.equal(problems(react.body!, request.body), null);
      assert.equal(request.headers['Idempotency-Key'], 'react-5678-1');
      assert.deepEqual(Object.keys(request.headers).sort(), ['Accept', 'Authorization', 'Content-Type', 'Idempotency-Key', 'User-Agent']);
    }
  });

  it('is not sent without a key: "undefined" is one the API takes, and every reaction would have it', async () => {
    const { client, requests } = fakeApi(reacted);
    for (const options of [undefined, null, {}, 'react-5678-1', ...[undefined, null, 12345678, '', 'react 5678', 'react\r\nX-Other: 1', 'react-é'].map((idempotencyKey) => ({ idempotencyKey }))]) {
      await assert.rejects(client.messages.react('1234', '5678', { emoji: '👍' }, options as never), { name: 'ChatwiseError', message: /^messages\.react needs an idempotencyKey/ });
    }
    assert.equal(requests.length, 0);
  });

  const REPEATED = new Set(['RATE_LIMITED', 'SERVER_ERROR']);

  it('is repeated after these of the spec\'s errors', () => {
    const names = errors(react).map(({ name }) => name);
    assert.ok(names.includes('REACTION_WINDOW_CLOSED') && names.includes('REACTION_NOT_SUPPORTED'));
    assert.deepEqual([...REPEATED].filter((name) => !names.includes(name)), []);
  });

  for (const { status, name, body } of errors(react)) {
    it(`is ${REPEATED.has(name) ? '' : 'not '}repeated after ${name}`, async () => {
      const { client, requests } = fakeApi([{ status, body }, reacted]);
      await withoutWaiting(async () => {
        if (REPEATED.has(name)) await client.messages.react('1234', '5678', { emoji: '👍' }, KEY);
        else assert.deepEqual((await thrown(client.messages.react('1234', '5678', { emoji: '👍' }, KEY)) as APIError).body, body);
      });
      assert.equal(requests.length, REPEATED.has(name) ? 2 : 1);
    });
  }

  it('is repeated with the same key and emoji after a network error, a 5xx or SEND_IN_PROGRESS, like a reply', async () => {
    const network = Object.assign(new TypeError('fetch failed'), { cause: new Error('read ECONNRESET') });
    const { client, requests } = fakeApi([network, { status: 503, body: '' }, coded(409, 'SEND_IN_PROGRESS'), { status: 200, body: '' }, reacted]);
    await withoutWaiting(() => client.messages.react('1234', '5678', { emoji: '👍' }, { ...KEY, maxRetries: 4 }));
    assert.equal(requests.length, 5);
    for (const request of requests) assert.deepEqual(request, requests[0]);
  });

  it('is never repeated after SEND_OUTCOME_UNKNOWN, also when it follows a failure', async () => {
    for (const unknown of [coded(409, 'SEND_OUTCOME_UNKNOWN'), coded(502, 'SEND_OUTCOME_UNKNOWN')]) {
      const { client, requests } = fakeApi([{ status: 500, body: {} }, unknown, reacted]);
      let error: APIError | undefined;
      await withoutWaiting(async () => { error = await thrown(client.messages.react('1234', '5678', { emoji: '👍' }, { ...KEY, maxRetries: 10 })) as APIError; });
      assert.equal(error?.status, unknown.status);
      assert.equal(error?.code, 'SEND_OUTCOME_UNKNOWN');
      assert.equal(requests.length, 2);
    }
  });

  it('stops after maxRetries, with the last error', async () => {
    for (const [maxRetries, expected] of [[0, 1], [1, 2], [undefined, 3]] as const) {
      const { client, requests } = fakeApi({ status: 500, body: { message: 'Internal server error' } });
      let error: Error | undefined;
      await withoutWaiting(async () => { error = await thrown(client.messages.react('1234', '5678', { emoji: '👍' }, { ...KEY, maxRetries })); });
      assert.equal(error?.name, 'ServerError');
      assert.equal(requests.length, expected);
    }
  });
});

describe('the workspace', () => {
  it('counts conversations in a range, with Dates as ISO 8601', async () => {
    const metrics = operation('getInboxMetrics');
    const { client, requests } = fakeApi(answer('getInboxMetrics'));
    const result = await client.inboxMetrics.get({
      from: new Date('2026-11-01T00:00:00Z'), to: '2026-11-08T00:00:00Z', channel: 'WHATSAPP', groupBy: 'channel',
    });
    assert.deepEqual(result, data('getInboxMetrics'));
    const request = only(requests);
    assert.equal(request.method, 'GET');
    assert.equal(request.url.pathname, '/v1/inbox-metrics');
    assert.deepEqual(Object.fromEntries(request.url.searchParams), {
      from: '2026-11-01T00:00:00.000Z', to: '2026-11-08T00:00:00Z', channel: 'WHATSAPP', groupBy: 'channel',
    });
    for (const [name, value] of request.url.searchParams) {
      assert.equal(problems(metrics.parameters.find((parameter) => parameter.name === name)!.schema, value), null, name);
    }
    assert.equal(request.body, undefined);
  });

  it('lists its categories and team members as arrays, without pages', async () => {
    for (const [operationId, call, pathname] of [
      ['listCategories', (client: Chatwise) => client.categories.list(), '/v1/categories'],
      ['listTeamMembers', (client: Chatwise) => client.teamMembers.list(), '/v1/team-members'],
    ] as const) {
      const { client, requests } = fakeApi(answer(operationId));
      const result = await call(client);
      assert.ok(Array.isArray(result));
      assert.deepEqual(result, data(operationId));
      const request = only(requests);
      assert.equal(request.url.pathname, pathname);
      assert.equal(request.url.search, '');
    }
  });
});

describe('Instagram automations', () => {
  const posts = success(operation('listInstagramPosts')).example.data;

  it('list posts a page at a time, by the number of the next one', async () => {
    const { client, requests } = fakeApi([{ body: { data: { ...posts, nextPage: 2 } } }, { body: { data: posts } }]);
    const read: unknown[] = [];
    for (let page: number | null = 1; page !== null;) {
      const { posts: some, nextPage } = await client.automations.listInstagramPosts({ page, limit: 50, accountId: '12' });
      read.push(...some);
      page = nextPage;
    }
    assert.equal(read.length, 2);
    assert.deepEqual(requests.map(({ url }) => url.search), ['?page=1&limit=50&accountId=12', '?page=2&limit=50&accountId=12']);
    for (const { url } of requests) assert.equal(url.pathname, '/v1/automations/instagram-posts');
    const page = operation('listInstagramPosts').parameters.find(({ name }) => name === 'page')!;
    assert.equal(problems(page.schema, requests[1]!.url.searchParams.get('page')), null);
  });

  it('list the first page without filters', async () => {
    const { client, requests } = fakeApi(answer('listInstagramPosts'));
    assert.deepEqual(await client.automations.listInstagramPosts(), posts);
    assert.equal(only(requests).url.search, '');
  });

  it('read a post\'s rule, or an account\'s', async () => {
    for (const [params, search] of [[{ postId: '17900000000000003' }, '?postId=17900000000000003'], [{ accountId: '12' }, '?accountId=12'], [undefined, '']] as const) {
      const { client, requests } = fakeApi(answer('getCommentToDmRule'));
      assert.deepEqual(await client.automations.getCommentToDm(params), data('getCommentToDmRule'));
      const request = only(requests);
      assert.equal(request.method, 'GET');
      assert.equal(request.url.pathname, '/v1/automations/comment-to-dm');
      assert.equal(request.url.search, search);
    }
  });

  it('save a rule as it is given, with null for an account\'s rule and for a new one', async () => {
    const save = operation('saveCommentToDmRule');
    const params = { postId: null, accountId: '12', expectedRevision: null, settings: { isActive: false, dmButtons: [{ label: 'Shop', link: 'https://example.com/blue' }] } };
    const { client, requests } = fakeApi(answer('saveCommentToDmRule'));
    assert.deepEqual(await client.automations.saveCommentToDm(params), data('saveCommentToDmRule'));
    const request = only(requests);
    assert.equal(request.method, 'PUT');
    assert.equal(request.url.pathname, '/v1/automations/comment-to-dm');
    assert.deepEqual(request.body, params);
    assert.equal(problems(save.body!, request.body), null);
  });
});

describe('the errors of the changes', () => {
  const changes: [string, (client: Chatwise) => Promise<unknown>][] = [
    ['setConversationStatus', (client) => client.conversations.setStatus('1234', { status: 'resolved', expectedLatestMessageId: '5680' })],
    ['assignConversation', (client) => client.conversations.assign('1234', { assigneeId: '77' })],
    ['markConversationRead', (client) => client.conversations.markRead('1234')],
    ['updateConversationContext', (client) => client.conversations.updateContext('1234', { text: null, expectedRevision: 3 })],
    ['reactToMessage', (client) => client.messages.react('1234', '5678', { emoji: '👍' }, { idempotencyKey: 'react-5678-1' })],
    ['saveCommentToDmRule', (client) => client.automations.saveCommentToDm({ postId: null, expectedRevision: null, settings: { isActive: true } })],
  ];

  for (const [operationId, call] of changes) {
    for (const { status, name, body } of errors(operation(operationId)).filter((error) => [403, 409].includes(error.status) && error.name !== 'SCOPE_MISSING')) {
      it(`${operationId}: ${name} is a ${status === 403 ? 'PermissionDeniedError' : 'ConflictError'} with its code`, async () => {
        const { client, requests } = fakeApi({ status, body });
        const error = await thrown(call(client)) as APIError;
        assert.equal(error.name, status === 403 ? 'PermissionDeniedError' : 'ConflictError');
        assert.equal(error.code, body.code);
        assert.ok(error.code);
        assert.equal(requests.length, 1, 'it is not repeated');
      });
    }
  }

  it('cover the codes that say something changed since it was read, and that the key\'s creator may not', () => {
    const codes = new Set(changes.flatMap(([operationId]) => errors(operation(operationId)).map(({ body }) => body.code)));
    for (const code of ['CONVERSATION_CHANGED', 'CONTEXT_CONFLICT', 'AUTOMATION_CHANGED', 'CHANGE_NOT_PERMITTED', 'SEND_NOT_PERMITTED']) assert.ok(codes.has(code), code);
  });
});
