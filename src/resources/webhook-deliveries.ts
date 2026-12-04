import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type { ListWebhookDeliveriesParams, WebhookDelivery, WebhookDeliveryDetails } from '../generated/types.js';

/** What was sent to an endpoint. Deliveries are kept for 30 days. */
export class WebhookDeliveries {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists an endpoint's deliveries, newest first.
   *
   * Scope: `webhooks:read`.
   */
  list(endpointId: string, params: ListWebhookDeliveriesParams = {}, options?: RequestOptions): PagePromise<WebhookDelivery> {
    return list(this.#request, () => path`/v1/webhook-endpoints/${endpointId}/deliveries`, params, options);
  }

  /**
   * Reads one delivery, with the payload it sends and its attempts, oldest first. Each redelivery starts a new
   * run of attempts, numbered from 1 again, and `run` says which run an attempt belongs to.
   *
   * Scope: `webhooks:read`, and `messages:read` if it is for a `message.*` event.
   */
  async get(deliveryId: string, options?: RequestOptions): Promise<WebhookDeliveryDetails> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/webhook-deliveries/${deliveryId}` }, options);
    return data as WebhookDeliveryDetails;
  }

  /**
   * Sends a delivery again, with the same event id, as a new run of attempts that starts from the first. The
   * earlier attempts stay in `attemptLog`, in their own run. If Chatwise was waiting before it tries the
   * endpoint again, the wait ends. A `BadRequestError` says that it can't be sent again: its message was
   * unsent, deleted or hidden, or its comment hidden or no longer stored.
   *
   * Scope: `webhooks:write`, and `messages:read` if it is for a `message.*` event.
   */
  async redeliver(deliveryId: string, options?: RequestOptions): Promise<WebhookDeliveryDetails> {
    const { data } = await this.#request({ method: 'POST', path: path`/v1/webhook-deliveries/${deliveryId}/redeliver` }, options);
    return data as WebhookDeliveryDetails;
  }
}
