import { path, type RequestOptions, type Requester } from '../core/http.js';
import type {
  CreateWebhookEndpointParams,
  DeleteWebhookEndpointResult,
  RotateWebhookSecretResult,
  TestWebhookEndpointResult,
  UpdateWebhookEndpointParams,
  WebhookEndpoint,
  WebhookEndpointWithSecret,
} from '../generated/types.js';

/** Where Chatwise sends events. */
export class WebhookEndpoints {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the workspace's webhook endpoints, oldest first. There are at most 10, so there are no pages.
   *
   * Scope: `webhooks:read`.
   */
  async list(options?: RequestOptions): Promise<WebhookEndpoint[]> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/webhook-endpoints' }, options);
    return data as WebhookEndpoint[];
  }

  /**
   * Creates an endpoint. Store `signingSecret` right away: it is returned only here.
   *
   * Scope: `webhooks:write`, and `messages:read` to subscribe to `message.*` events.
   */
  async create(params: CreateWebhookEndpointParams, options?: RequestOptions): Promise<WebhookEndpointWithSecret> {
    const { data } = await this.#request({ method: 'POST', path: '/v1/webhook-endpoints', body: params }, options);
    return data as WebhookEndpointWithSecret;
  }

  /**
   * Reads one endpoint and how its deliveries are going.
   *
   * Scope: `webhooks:read`.
   */
  async get(endpointId: string, options?: RequestOptions): Promise<WebhookEndpoint> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/webhook-endpoints/${endpointId}` }, options);
    return data as WebhookEndpoint;
  }

  /**
   * Changes an endpoint: only the fields you pass, at least one. `status: 'PAUSED'` stops new
   * deliveries, and `status: 'ACTIVE'` resumes them, also after Chatwise disabled the endpoint. It clears
   * the endpoint's failures and any wait (`health.backoffUntil`), and so does a new `url`, which also
   * receives the deliveries that were already waiting.
   *
   * Scope: `webhooks:write`, and `messages:read` if the endpoint has `message.*` events before or after the change.
   */
  async update(endpointId: string, params: UpdateWebhookEndpointParams, options?: RequestOptions): Promise<WebhookEndpoint> {
    const { data } = await this.#request({ method: 'PATCH', path: path`/v1/webhook-endpoints/${endpointId}`, body: params }, options);
    return data as WebhookEndpoint;
  }

  /**
   * Deletes an endpoint and cancels its deliveries that weren't sent yet.
   *
   * Scope: `webhooks:write`.
   */
  async delete(endpointId: string, options?: RequestOptions): Promise<DeleteWebhookEndpointResult> {
    const { data } = await this.#request({ method: 'DELETE', path: path`/v1/webhook-endpoints/${endpointId}` }, options);
    return data as DeleteWebhookEndpointResult;
  }

  /**
   * Sends a signed `webhook.test` event now, also to a paused endpoint, and returns what your endpoint
   * answered. Check `delivered`: this doesn't throw when your endpoint failed. If Chatwise is waiting
   * before it tries the endpoint again (`health.backoffUntil`), a test that succeeds ends the wait.
   *
   * Scope: `webhooks:write`.
   */
  async test(endpointId: string, options?: RequestOptions): Promise<TestWebhookEndpointResult> {
    const { data } = await this.#request({ method: 'POST', path: path`/v1/webhook-endpoints/${endpointId}/test` }, options);
    return data as TestWebhookEndpointResult;
  }

  /**
   * Replaces the signing secret. Store it right away: it is returned only here. For 24 hours deliveries
   * are signed with the previous secret too.
   *
   * Scope: `webhooks:write`, and `messages:read` if the endpoint has `message.*` events.
   */
  async rotateSecret(endpointId: string, options?: RequestOptions): Promise<RotateWebhookSecretResult> {
    const { data } = await this.#request({ method: 'POST', path: path`/v1/webhook-endpoints/${endpointId}/rotate-secret` }, options);
    return data as RotateWebhookSecretResult;
  }
}
