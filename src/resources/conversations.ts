import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type {
  Conversation,
  ListConversationsParams,
  PauseConversationAiParams,
  PauseConversationAiResult,
  ResumeConversationAiResult,
} from '../generated/types.js';

/** The conversations in the workspace's inbox, and the pause of the AI on them. */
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
   * Reads one conversation: its channel, status and customer, and whether the AI is paused on it
   * (`aiPaused`, `aiPausedUntil`).
   *
   * Scope: `conversations:read`.
   */
  async get(conversationId: string, options?: RequestOptions): Promise<Conversation> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/conversations/${conversationId}` }, options);
    return data as Conversation;
  }

  /**
   * Pauses the AI agents the workspace set up in Chatwise on a conversation, for `minutes` (15 to 43,200) or,
   * with `minutes: null`, until someone resumes them: to hand it to a person, for example. It replaces any pause
   * the conversation has, also a teammate's, and a repeat starts it again from now. Only those AI agents obey it:
   * nothing in the API is refused because of it, and `messages.reply` still sends.
   *
   * The key's creator must be an admin or owner of the workspace, or it throws a `PermissionDeniedError` with the
   * code `AI_PAUSE_NOT_PERMITTED`. The answer is the pause, not the conversation. It is retried only after a 429:
   * after anything but a 4xx it may have been paused.
   *
   * Scope: `messages:reply`.
   */
  async pauseAi(conversationId: string, params: PauseConversationAiParams, options?: RequestOptions): Promise<PauseConversationAiResult> {
    const { data } = await this.#request({ method: 'PUT', path: path`/v1/conversations/${conversationId}/ai-pause`, body: params }, options);
    return data as PauseConversationAiResult;
  }

  /**
   * Resumes the AI agents the workspace set up in Chatwise on a conversation, whoever paused them. A conversation
   * that isn't paused stays as it is, and who it is assigned to doesn't change.
   *
   * The key's creator must be an admin or owner of the workspace, or it throws a `PermissionDeniedError` with the
   * code `AI_PAUSE_NOT_PERMITTED`. The answer is the pause, now off. It is retried only after a 429.
   *
   * Scope: `messages:reply`.
   */
  async resumeAi(conversationId: string, options?: RequestOptions): Promise<ResumeConversationAiResult> {
    const { data } = await this.#request({ method: 'DELETE', path: path`/v1/conversations/${conversationId}/ai-pause` }, options);
    return data as ResumeConversationAiResult;
  }
}
