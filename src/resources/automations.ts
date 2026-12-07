import type { RequestOptions, Requester } from '../core/http.js';
import type {
  GetCommentToDmRuleParams,
  GetCommentToDmRuleResult,
  ListInstagramPostsParams as ListInstagramPostsQuery,
  ListInstagramPostsResult,
  SaveCommentToDmRuleParams,
  SaveCommentToDmRuleResult,
} from '../generated/types.js';

/** The filters of `automations.listInstagramPosts`. */
export type ListInstagramPostsParams = Omit<ListInstagramPostsQuery, 'page'> & {
  /**
   * The page, from 1: the `nextPage` of the one before.
   * @defaultValue 1
   */
  page?: number | string | undefined;
};

/** The Comment-to-DM rules of Instagram posts, which answer comments with a DM, a public reply, or both. */
export class Automations {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the posts and reels of the workspace's Instagram accounts that Chatwise has synced, newest first, with whether
   * each has a Comment-to-DM rule of its own that is on: `commentToDmActive` is null when it has none, and the
   * account's rule applies. It returns one page, of at most 50. Pass its `nextPage` as `page` for the next one, until
   * that is null.
   *
   * Scope: `automations:read`.
   */
  async listInstagramPosts(params: ListInstagramPostsParams = {}, options?: RequestOptions): Promise<ListInstagramPostsResult> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/automations/instagram-posts', query: params }, options);
    return data as ListInstagramPostsResult;
  }

  /**
   * Reads the Comment-to-DM rule of a post, or without `postId`, the rule of an Instagram account for its posts without
   * one of their own. Then pass the account's `accountId` if the workspace has more than one, or it throws a
   * `BadRequestError` with the code `ACCOUNT_REQUIRED`. `rule` is null when there is none.
   *
   * Scope: `automations:read`.
   */
  async getCommentToDm(params: GetCommentToDmRuleParams = {}, options?: RequestOptions): Promise<GetCommentToDmRuleResult> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/automations/comment-to-dm', query: params }, options);
    return data as GetCommentToDmRuleResult;
  }

  /**
   * Creates or changes the Comment-to-DM rule of a post, or with `postId: null`, the rule of an Instagram account for
   * its posts without one of their own. An active rule answers new comments that match, with a DM to the commenter, a
   * public reply, or both. Settings you leave out keep their value, and a new rule is off unless `isActive` is true.
   *
   * Read the rule first, and pass its `revision` as `expectedRevision`, or null to create one where there is none: if
   * it changed since, it throws a `ConflictError` with the code `AUTOMATION_CHANGED`, and nothing changed.
   *
   * It is saved for the person who created the key, who must be an admin or owner of the workspace, or it throws a
   * `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED`. The workspace's subscription must be active. It is
   * retried only after a 429: after anything but a 4xx it may have been saved.
   *
   * Scope: `automations:write`.
   */
  async saveCommentToDm(params: SaveCommentToDmRuleParams, options?: RequestOptions): Promise<SaveCommentToDmRuleResult> {
    const { data } = await this.#request({ method: 'PUT', path: '/v1/automations/comment-to-dm', body: params }, options);
    return data as SaveCommentToDmRuleResult;
  }
}
