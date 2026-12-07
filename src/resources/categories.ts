import type { RequestOptions, Requester } from '../core/http.js';
import type { Category } from '../generated/types.js';

/** The categories conversations are sorted into. */
export class Categories {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the workspace's active categories: those members made (`origin` is `manual`), and those Chatwise suggested
   * and a member accepted (`ai`). There are at most 100, so there are no pages.
   *
   * Scope: `conversations:read`.
   */
  async list(options?: RequestOptions): Promise<Category[]> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/categories' }, options);
    return data as Category[];
  }
}
