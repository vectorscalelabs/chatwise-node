import { ChatwiseError } from '../core/errors.js';
import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type {
  ListConversationMessagesParams,
  ListMessagesParams,
  Message,
  SendMessageParams as SendMessageBody,
  SendMessageResult,
} from '../generated/types.js';

/** A template to send by id, and its values. */
export type SendMessageParams = Omit<SendMessageBody, 'channel' | 'templateId'> & {
  /** The template's `id`. */
  templateId: string;
  /**
   * The channel to send on. Only WhatsApp templates can be sent.
   * @defaultValue 'WHATSAPP'
   */
  channel?: 'WHATSAPP' | undefined;
};

/** Messages on every channel. */
export class Messages {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists messages across the workspace, or searches their text. Deleted and hidden messages are left out.
   *
   * Scope: `messages:read`.
   */
  list(params: ListMessagesParams = {}, options?: RequestOptions): PagePromise<Message> {
    return list(this.#request, () => '/v1/messages', params, options);
  }

  /**
   * Lists one conversation's messages. Deleted and hidden messages are left out.
   *
   * Scope: `messages:read`.
   */
  listInConversation(conversationId: string, params: ListConversationMessagesParams = {}, options?: RequestOptions): PagePromise<Message> {
    return list(this.#request, () => path`/v1/conversations/${conversationId}/messages`, params, options);
  }

  /**
   * Reads one message. A deleted or hidden message is not found.
   *
   * Scope: `messages:read`.
   */
  async get(conversationId: string, messageId: string, options?: RequestOptions): Promise<Message> {
    const { data } = await this.#request(
      { method: 'GET', path: path`/v1/conversations/${conversationId}/messages/${messageId}` }, options);
    return data as Message;
  }

  /**
   * Sends an approved WhatsApp template by its id. The answer means WhatsApp accepted the message, not
   * that it was delivered. To send one by its name, use `whatsappTemplates.send`.
   *
   * Sending twice sends two messages, so this is retried only after a 429. After anything but a 4xx
   * (a timeout, a connection error, an abort, a 5xx) it may have been sent, even if the conversation
   * doesn't show it, so check before you send again.
   *
   * Scope: `messages:send`.
   */
  async send(params: SendMessageParams, options?: RequestOptions): Promise<SendMessageResult> {
    const channel: string = params?.channel ?? 'WHATSAPP';
    // The API answers 201 to these too, and sends nothing.
    if (!params?.templateId) throw new ChatwiseError('messages.send needs a templateId: without one nothing would be sent.');
    if (channel !== 'WHATSAPP') throw new ChatwiseError('messages.send can only send on WHATSAPP: on another channel nothing would be sent.');
    const { data } = await this.#request({ method: 'POST', path: '/v1/messages', body: { ...params, channel } }, options);
    return data as SendMessageResult;
  }
}
