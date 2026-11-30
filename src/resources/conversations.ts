import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type { Conversation, ListConversationsParams } from '../generated/types.js';

/** The conversations in the workspace's inbox. */
export class Conversations {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists conversations, or finds them by customer. The latest activity comes first. One that gets a
   * message while you read the pages moves to the top, so you can miss it.
   *
   * Scope: `conversations:read`.
   */
  list(params: ListConversationsParams = {}, options?: RequestOptions): PagePromise<Conversation> {
    return list(this.#request, () => '/v1/conversations', params, options);
  }

  /**
   * Reads one conversation: its channel, status and customer.
   *
   * Scope: `conversations:read`.
   */
  async get(conversationId: string, options?: RequestOptions): Promise<Conversation> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/conversations/${conversationId}` }, options);
    return data as Conversation;
  }
}
