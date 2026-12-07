import type { RequestOptions, Requester } from '../core/http.js';
import type { GetInboxMetricsParams, GetInboxMetricsResult } from '../generated/types.js';

/** Counts of the workspace's conversations. */
export class InboxMetrics {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Counts the conversations with a visible message from `from` until `to`, which isn't included, those with one from
   * the customer, and how many of them are open or resolved now. A conversation counts once however many messages it
   * had. With `groupBy`, also by their category, assignee or channel now, at most 100 groups: `groupsTruncated` says
   * when there were more.
   *
   * Scope: `conversations:read`.
   */
  async get(params: GetInboxMetricsParams, options?: RequestOptions): Promise<GetInboxMetricsResult> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/inbox-metrics', query: params }, options);
    return data as GetInboxMetricsResult;
  }
}
