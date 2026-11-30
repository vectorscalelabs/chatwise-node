import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Conversation } from '@chatwise/node';
import { fakeApi, thrown, type SentRequest } from './support/fake-api.js';

const PAGES: Record<string, { ids: string[]; next: string | null }> = {
  '': { ids: ['1', '2'], next: 'second' },
  second: { ids: ['3', '4'], next: 'third' },
  third: { ids: ['5'], next: null },
};

function pagedApi() {
  return fakeApi(({ url }: SentRequest) => {
    const page = PAGES[url.searchParams.get('cursor') ?? '']!;
    return { body: { data: page.ids.map((id) => ({ id })), pagination: { nextCursor: page.next } } };
  });
}

async function ids(list: AsyncIterable<{ id: string }>): Promise<string> {
  const found: string[] = [];
  for await (const { id } of list) found.push(id);
  return found.join('');
}

describe('lists', () => {
  it('iterate over every item, with the same filters on every page', async () => {
    const { client, requests } = pagedApi();
    assert.equal(await ids(client.conversations.list({ status: 'open', limit: 2 })), '12345');
    assert.deepEqual(requests.map(({ url }) => url.search),
      ['?status=open&limit=2', '?status=open&limit=2&cursor=second', '?status=open&limit=2&cursor=third']);
  });

  it('can be iterated over with every method that has pages', async () => {
    const { client, requests } = pagedApi();
    for (const list of [client.messages.list(), client.messages.listInConversation('7'), client.whatsappTemplates.list(),
      client.webhookDeliveries.list('we_1')]) {
      assert.equal(await ids(list), '12345');
    }
    assert.deepEqual([...new Set(requests.map(({ url }) => url.pathname))],
      ['/v1/messages', '/v1/conversations/7/messages', '/v1/whatsapp/templates', '/v1/webhook-endpoints/we_1/deliveries']);
  });

  it('request only what is read', async () => {
    const { client, requests } = pagedApi();
    for await (const { id } of client.conversations.list()) {
      if (id === '3') break;
    }
    assert.equal(requests.length, 2);
  });

  it('request nothing until they are read, and their first page once', async () => {
    const { client, requests } = pagedApi();
    const list = client.conversations.list();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(requests.length, 0);
    const [first, again] = await Promise.all([list, list]);
    assert.equal(first, again);
    assert.equal(requests.length, 1);
  });

  it('give a page when they are awaited', async () => {
    const { client } = pagedApi();
    const first = await client.conversations.list();
    assert.deepEqual(first.data.map(({ id }) => id), ['1', '2']);
    assert.equal(first.nextCursor, 'second');
    assert.equal(first.hasNextPage(), true);
    const second = await first.getNextPage();
    assert.deepEqual(second?.data.map(({ id }) => id), ['3', '4']);
    const third = await second!.getNextPage();
    assert.equal(third!.hasNextPage(), false);
    assert.equal(third!.nextCursor, null);
    assert.equal(await third!.getNextPage(), null);
    assert.equal(await ids(second!), '345', 'a page goes on with the pages after it');
  });

  it('start from a cursor', async () => {
    const { client } = pagedApi();
    assert.equal(await ids(client.conversations.list({ cursor: 'second' })), '345');
  });

  it('give pages', async () => {
    const { client } = pagedApi();
    const sizes: number[] = [];
    for await (const page of client.conversations.list().pages()) sizes.push(page.data.length);
    assert.deepEqual(sizes, [2, 2, 1]);
  });

  it('are promises', async () => {
    const { client } = pagedApi();
    const list = client.conversations.list();
    assert.equal(Object.prototype.toString.call(list), '[object PagePromise]');
    let ended = false;
    const first = await list.then((page) => page.data[0]).finally(() => { ended = true; });
    assert.equal(first?.id, '1');
    assert.ok(ended);
  });

  it('end with an empty last page', async () => {
    const { client } = fakeApi({ body: { data: [], pagination: { nextCursor: null } } });
    assert.equal(await ids(client.conversations.list()), '');
  });

  it('go on after an empty page that is not the last', async () => {
    const { client } = fakeApi([
      { body: { data: [], pagination: { nextCursor: 'a' } } },
      { body: { data: [{ id: '1' }], pagination: { nextCursor: null } } },
    ]);
    assert.equal(await ids(client.conversations.list()), '1');
  });

  it('are not affected when their filters are changed afterwards', async () => {
    const { client, requests } = pagedApi();
    const params: { status: 'open' | 'resolved' } = { status: 'open' };
    const list = client.conversations.list(params);
    params.status = 'resolved';
    await ids(list);
    assert.ok(requests.every(({ url }) => url.searchParams.get('status') === 'open'));
  });

  it('are not affected when a date in their filters is changed afterwards', async () => {
    const { client, requests } = pagedApi();
    const from = new Date('2026-11-01T00:00:00Z');
    const list = client.conversations.list({ from });
    from.setUTCFullYear(2020);
    const first = await list;
    from.setTime(0);
    await ids(first);
    assert.deepEqual([...new Set(requests.map(({ url }) => url.searchParams.get('from')))], ['2026-11-01T00:00:00.000Z']);
    assert.equal(requests.length, 3);
  });

  it('stop when the API gives the same cursor again', async () => {
    const { client, requests } = fakeApi({ body: { data: [{ id: '1' }], pagination: { nextCursor: 'same' } } });
    await assert.rejects(ids(client.conversations.list()), { name: 'ChatwiseError', message: /same page again/ });
    assert.equal(requests.length, 2);
  });

  it('stop when the API goes round in circles', async () => {
    for (const backTo of ['a', 'b']) {
      const next: Record<string, string> = { '': 'a', a: 'b', b: 'c', c: backTo };
      const { client, requests } = fakeApi(({ url }) => ({ body: { data: [{ id: '1' }], pagination: { nextCursor: next[url.searchParams.get('cursor') ?? '']! } } }));
      await assert.rejects(ids(client.conversations.list()), { name: 'ChatwiseError', message: /same pages again/ });
      assert.equal(requests.length, 4);
    }
  });

  it('can give the same next page twice', async () => {
    const { client } = pagedApi();
    const first = await client.conversations.list();
    const [one, two] = [await first.getNextPage(), await first.getNextPage()];
    assert.deepEqual(one?.data, two?.data);
    assert.equal(await ids(first), '12345');
    assert.equal(await ids(first), '12345');
  });

  for (const body of [{ data: [] }, { data: [], pagination: {} }, { data: {}, pagination: { nextCursor: null } }, { data: [], pagination: { nextCursor: 7 } },
    { data: [], pagination: null }]) {
    it(`do not take ${JSON.stringify(body)} for a page`, async () => {
      const { client } = fakeApi({ body });
      await assert.rejects(client.conversations.list().then(), { name: 'ChatwiseError', message: /doesn't understand/ });
    });
  }

  it('reject with what went wrong, also on a later page', async () => {
    const { client } = fakeApi([
      { body: { data: [{ id: '1' }], pagination: { nextCursor: 'a' } } },
      { status: 400, body: { object: 'Pagination', field: 'cursor', message: 'Invalid cursor or cursor does not match this request' } },
    ]);
    const seen: Conversation[] = [];
    const error = await thrown(async () => {
      for await (const conversation of client.conversations.list()) seen.push(conversation);
    });
    assert.equal(error.name, 'BadRequestError');
    assert.equal(seen.length, 1);
    assert.equal(await fakeApi({ status: 404 }).client.messages.listInConversation('1').catch((found: Error) => found.name), 'NotFoundError');
  });

  it('stop when their signal aborts', async () => {
    const controller = new AbortController();
    const { client, requests } = pagedApi();
    const error = await thrown(async () => {
      for await (const { id } of client.conversations.list({}, { signal: controller.signal })) {
        if (id === '2') controller.abort();
      }
    });
    assert.equal(error.name, 'RequestAbortedError');
    assert.equal(requests.length, 1);
  });
});
