import { ChatwiseError } from './errors.js';
import type { RequestOptions, Requester } from './http.js';

/** One page of a list. Iterating over it goes through this page's items and those of the pages after it. */
export class Page<Item> implements AsyncIterable<Item> {
  /** The items of this page. */
  readonly data: Item[];
  /** Where the next page starts, or null on the last page. Pass it as `cursor`, with the same filters and order. */
  readonly nextCursor: string | null;
  readonly #next: (cursor: string) => Promise<Page<Item>>;

  /** @internal */
  constructor(data: Item[], nextCursor: string | null, next: (cursor: string) => Promise<Page<Item>>) {
    this.data = data;
    this.nextCursor = nextCursor;
    this.#next = next;
  }

  hasNextPage(): boolean {
    return this.nextCursor !== null;
  }

  /** The next page, or null after the last one. */
  async getNextPage(): Promise<Page<Item> | null> {
    return this.nextCursor === null ? null : this.#next(this.nextCursor);
  }

  /** This page and the ones after it. */
  async *pages(): AsyncGenerator<Page<Item>, void, undefined> {
    yield this;
    const seen = new Set([this.nextCursor]);
    for (let page = await this.getNextPage(); page; page = await page.getNextPage()) {
      yield page;
      if (page.nextCursor !== null && seen.has(page.nextCursor)) throw new ChatwiseError('Chatwise answered with the same pages again.');
      seen.add(page.nextCursor);
    }
  }

  /** The items of this page and of the pages after it. */
  async *[Symbol.asyncIterator](): AsyncGenerator<Item, void, undefined> {
    for await (const page of this.pages()) yield* page.data;
  }
}

/**
 * A list that isn't read yet. `await` it for its first page, or iterate over it with `for await` for
 * every item. Nothing is requested before that.
 */
export class PagePromise<Item> implements Promise<Page<Item>>, AsyncIterable<Item> {
  readonly #load: () => Promise<Page<Item>>;
  #first: Promise<Page<Item>> | undefined;

  /** @internal */
  constructor(load: () => Promise<Page<Item>>) {
    this.#load = load;
  }

  get [Symbol.toStringTag](): string {
    return 'PagePromise';
  }

  #page(): Promise<Page<Item>> {
    return (this.#first ??= this.#load());
  }

  then<Result1 = Page<Item>, Result2 = never>(
    onFulfilled?: ((page: Page<Item>) => Result1 | PromiseLike<Result1>) | null,
    // `any`, as in Promise itself.
    onRejected?: ((reason: any) => Result2 | PromiseLike<Result2>) | null, // eslint-disable-line @typescript-eslint/no-explicit-any
  ): Promise<Result1 | Result2> {
    return this.#page().then(onFulfilled, onRejected);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  catch<Result = never>(onRejected?: ((reason: any) => Result | PromiseLike<Result>) | null): Promise<Page<Item> | Result> {
    return this.#page().catch(onRejected);
  }

  finally(onFinally?: (() => void) | null): Promise<Page<Item>> {
    return this.#page().finally(onFinally);
  }

  /** The pages, from the first. */
  async *pages(): AsyncGenerator<Page<Item>, void, undefined> {
    yield* (await this.#page()).pages();
  }

  /** The items of every page. */
  async *[Symbol.asyncIterator](): AsyncGenerator<Item, void, undefined> {
    yield* await this.#page();
  }
}

/** A list with pages. `path` is a function so that a bad id rejects like every other error. */
export function list<Item>(
  request: Requester,
  path: () => string,
  params: { cursor?: string | undefined },
  options: RequestOptions | undefined,
): PagePromise<Item> {
  // A copy, so that changing the filters afterwards, or one of their dates, doesn't change what the next
  // page is of.
  const query = Object.fromEntries(Object.entries({ ...params }).map(([name, value]: [string, unknown]) =>
    [name, value instanceof Date ? new Date(value) : value])) as typeof params;
  const load = async (cursor: string | undefined): Promise<Page<Item>> => {
    const operation = { method: 'GET', path: path(), query: { ...query, cursor } } as const;
    const { data, pagination } = await request(operation, options);
    const nextCursor = (pagination as { nextCursor?: unknown } | null | undefined)?.nextCursor;
    if (!Array.isArray(data) || (nextCursor !== null && typeof nextCursor !== 'string')) {
      throw new ChatwiseError(`Chatwise answered ${operation.path} with a list this version doesn't understand.`);
    }
    if (nextCursor !== null && nextCursor === cursor) {
      throw new ChatwiseError(`Chatwise answered ${operation.path} with the same page again.`);
    }
    return new Page<Item>(data as Item[], nextCursor, load);
  };
  return new PagePromise(() => load(query.cursor));
}
