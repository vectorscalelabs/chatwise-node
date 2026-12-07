import type { RequestOptions, Requester } from '../core/http.js';
import type { TeamMember } from '../generated/types.js';

/** The workspace's members, whom conversations can be assigned to. */
export class TeamMembers {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the workspace's members who accepted their invitation and can be assigned conversations. Pass a member's `id`
   * as `assigneeId` to `conversations.assign`. There are at most 100, so there are no pages.
   *
   * Scope: `conversations:read`.
   */
  async list(options?: RequestOptions): Promise<TeamMember[]> {
    const { data } = await this.#request({ method: 'GET', path: '/v1/team-members' }, options);
    return data as TeamMember[];
  }
}
