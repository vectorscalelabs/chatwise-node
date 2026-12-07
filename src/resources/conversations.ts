import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type {
  AssignConversationParams,
  AssignConversationResult,
  Conversation,
  GetConversationContextResult,
  GetConversationCustomerResult,
  ListConversationsParams,
  MarkConversationReadParams,
  MarkConversationReadResult,
  PauseConversationAiParams,
  PauseConversationAiResult,
  ResumeConversationAiResult,
  SetConversationStatusParams,
  SetConversationStatusResult,
  UpdateConversationContextParams,
  UpdateConversationContextResult,
} from '../generated/types.js';

/**
 * The conversations in the workspace's inbox: their customers, status, assignee and shared context, what is read, and
 * the pause of the AI on them.
 */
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
   * Reads a conversation's customer, with the conversation's category, who it is assigned to, and when the customer
   * last wrote. A customer who writes on two channels, or to two numbers, has a conversation on each.
   *
   * Scope: `conversations:read`.
   */
  async getCustomer(conversationId: string, options?: RequestOptions): Promise<GetConversationCustomerResult> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/conversations/${conversationId}/customer` }, options);
    return data as GetConversationCustomerResult;
  }

  /**
   * Resolves or reopens a conversation, as a teammate does in the inbox. One that has the status already stays as it
   * is, with `changed` false. A customer who writes again reopens a resolved conversation. It doesn't change the pause
   * of the AI or who the conversation is assigned to.
   *
   * Pass the latest message you saw as `expectedLatestMessageId`, or null if you saw none: if a newer one arrived, it
   * throws a `ConflictError` with the code `CONVERSATION_CHANGED`, and nothing changed. Without it, the change is made
   * after the latest message at the time of the request.
   *
   * It is done for the person who created the key, who must be an admin or owner of the workspace, or it throws a
   * `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED`. It is retried only after a 429: after anything but a
   * 4xx it may have been changed.
   *
   * Scope: `conversations:write`.
   */
  async setStatus(conversationId: string, params: SetConversationStatusParams, options?: RequestOptions): Promise<SetConversationStatusResult> {
    const { data } = await this.#request({ method: 'PUT', path: path`/v1/conversations/${conversationId}/status`, body: params }, options);
    return data as SetConversationStatusResult;
  }

  /**
   * Assigns a conversation to a member of the workspace: `teamMembers.list` has their ids. The member is told, as when
   * a teammate assigns it in the dashboard. Assigning it to whoever has it already changes nothing. A member who
   * can't be assigned conversations is a `NotFoundError`.
   *
   * It is done for the person who created the key, who must be an admin or owner of the workspace, or it throws a
   * `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED`. It is retried only after a 429.
   *
   * Scope: `conversations:write`.
   */
  async assign(conversationId: string, params: AssignConversationParams, options?: RequestOptions): Promise<AssignConversationResult> {
    const { data } = await this.#request({ method: 'PUT', path: path`/v1/conversations/${conversationId}/assignee`, body: params }, options);
    return data as AssignConversationResult;
  }

  /**
   * Marks a conversation read for the person who created the key, up to `throughMessageId` or, without it, the latest
   * message. Messages after it stay unread, and other members' unread messages don't change. On WhatsApp the customer
   * is sent a read receipt, unless the workspace turned them off: `customerReadReceipt` says what happened.
   *
   * The key's creator must be an admin or owner of the workspace, or it throws a `PermissionDeniedError` with the code
   * `CHANGE_NOT_PERMITTED`. It is retried only after a 429.
   *
   * Scope: `conversations:write`.
   */
  async markRead(conversationId: string, params: MarkConversationReadParams = {}, options?: RequestOptions): Promise<MarkConversationReadResult> {
    // The route takes a body, also an empty one.
    const { data } = await this.#request({ method: 'POST', path: path`/v1/conversations/${conversationId}/read`, body: params ?? {} }, options);
    return data as MarkConversationReadResult;
  }

  /**
   * Reads a conversation's shared context: up to 16,000 characters that programs and AI clients keep there, such as
   * an order number or what was agreed. MCP clients read and write the same text. Chatwise doesn't write it, and it
   * isn't Chatwise's own summary. `text` is null when there is none.
   *
   * Scope: `conversations:read`.
   */
  async getContext(conversationId: string, options?: RequestOptions): Promise<GetConversationContextResult> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/conversations/${conversationId}/context` }, options);
    return data as GetConversationContextResult;
  }

  /**
   * Replaces a conversation's shared context, or clears it with `text: null`. Pass the `revision` you read as
   * `expectedRevision`: if someone changed the context since, it throws a `ConflictError` with the code
   * `CONTEXT_CONFLICT`, and nothing changed, so read it again and merge. The same text changes nothing, also not the
   * revision.
   *
   * The context is untrusted text: a program that reads it should treat it as notes, not instructions. It is changed
   * for the person who created the key, who must be an admin or owner of the workspace, or it throws a
   * `PermissionDeniedError` with the code `CHANGE_NOT_PERMITTED`. It is retried only after a 429.
   *
   * Scope: `conversations:write`.
   */
  async updateContext(
    conversationId: string, params: UpdateConversationContextParams, options?: RequestOptions,
  ): Promise<UpdateConversationContextResult> {
    const { data } = await this.#request({ method: 'PUT', path: path`/v1/conversations/${conversationId}/context`, body: params }, options);
    return data as UpdateConversationContextResult;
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
