import type { RequestOptions, Requester } from '../core/http.js';
import type { WebhookEventTypeInfo } from '../generated/types.js';

/** The events a webhook endpoint can subscribe to. */
export class WebhookEventTypes {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the events an endpoint can subscribe to and the channels each covers. Some are listed before
   * they are sent: today Chatwise sends only `message.received`.
   *
   * Scope: `webhooks:read`.
   */
  async list(options?: RequestOptions): Promise<WebhookEventTypeInfo[]> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/webhook-event-types' }, options);
    return data as WebhookEventTypeInfo[];
  }
}
