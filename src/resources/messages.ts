import { ChatwiseError, type APIError } from '../core/errors.js';
import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type {
  ListConversationMessagesParams,
  ListMessagesParams,
  Message,
  MessageFile,
  ReactToMessageParams,
  ReactToMessageResult,
  ReplyMedia,
  SendMessageParams as SendMessageBody,
  SendMessageResult,
  SendReplyParams as SendReplyBody,
  SendReplyResult,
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

/** What to reply: a text, or a file. Not both, because a reply is one message. */
export type SendReplyParams = Omit<SendReplyBody, 'text' | 'media'> & (
  | {
    /** The message. At most 4,096 characters on WhatsApp, 4,000 on Website Chat, 2,000 on Messenger, and 1,000 bytes of UTF-8 on Instagram. */
    text: string;
    media?: undefined;
  }
  | {
    /** A file to send, which Chatwise downloads from its address. On every channel; on Website Chat an image, with its caption in the same message. */
    media: ReplyMedia;
    text?: undefined;
  }
);

export interface SendReplyOptions extends RequestOptions {
  /**
   * A key you choose for this message, 8 to 128 letters, digits, dots, underscores, hyphens or colons. A new
   * one for each message, and the same one, with the same conversation, content and API key, when you repeat
   * the call: for 30 days a repeat doesn't send the message again. Make it from what you answer, such as an
   * event's id. With another API key the same call sends another message.
   */
  idempotencyKey: string;
  /**
   * How long to wait for a file that takes longer to prepare, in milliseconds. A request answered
   * `MEDIA_PROCESSING` or `MEDIA_BUSY` is repeated as `Retry-After` says, if that is within this time after
   * the call began. These don't count as retries, which start again from 0 after each.
   * @defaultValue 600000, or 0 with `maxRetries: 0`
   */
  mediaTimeoutMs?: number | undefined;
}

export interface ReactToMessageOptions extends RequestOptions {
  /**
   * A key you choose for this reaction, 8 to 128 letters, digits, dots, underscores, hyphens or colons. A new one for
   * each reaction, and the same one, with the same message and emoji, when you repeat the call: a repeat answers with
   * the first one's result and sends nothing.
   */
  idempotencyKey: string;
}

/** Without one the header would be "undefined", which is a key the API takes, and the same for every call. */
function checkIdempotencyKey(method: string, idempotencyKey: unknown): asserts idempotencyKey is string {
  // Other characters can't be in a header. The rest is for the API to check.
  if (typeof idempotencyKey !== 'string' || !/^[\x21-\x7e]+$/.test(idempotencyKey)) {
    throw new ChatwiseError(`${method} needs an idempotencyKey: 8 to 128 letters, digits, dots, underscores, hyphens or colons.`);
  }
}

/**
 * The answers after which a send that the route recognizes by its key is repeated, besides a 429. Not after
 * SEND_OUTCOME_UNKNOWN, which a repeat only answers again.
 */
const repeatSend = ({ status, code }: APIError) => (status >= 500 ? code !== 'SEND_OUTCOME_UNKNOWN' : status === 409 && code === 'SEND_IN_PROGRESS');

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
   * Lists a message's files, at most 20. One that is `available` has a `url` that works for 5 minutes,
   * without an API key: don't send yours with it. List the files again for a new one.
   *
   * On every channel. A file on Instagram or Messenger can be `pending` for a moment after the message
   * arrives, and a story that a message replies to or mentions the account in isn't listed until it is
   * copied. On Website Chat a message has at most one file, its picture, which is always `available`.
   *
   * Scope: `messages:read`.
   */
  async listFiles(conversationId: string, messageId: string, options?: RequestOptions): Promise<MessageFile[]> {
    const { data } = await this.#request(
      { method: 'GET', path: path`/v1/conversations/${conversationId}/messages/${messageId}/files` }, options);
    return data as MessageFile[];
  }

  /**
   * Replies in a WhatsApp, Instagram, Messenger or Website Chat conversation, with a text or a file (on
   * Website Chat an image). The answer means the channel accepted the message, not that it was delivered.
   *
   * The route recognizes a repeat by `idempotencyKey`, so this is retried like a read, and after
   * `SEND_IN_PROGRESS`. If it still fails with one of these, with no answer, or with `MEDIA_PROCESSING`,
   * `MEDIA_DOWNLOAD_FAILED` or `Invalid API key`, call it again later, with the same key, content and API
   * key. Any other 4xx comes back until you fix what it names. A video on Messenger can take longer to send
   * than the retries last: after `SEND_IN_PROGRESS`, call again within a minute, or you can miss that it was
   * refused, and send it again.
   *
   * A reply is sent whoever else is in the conversation: an AI agent the workspace set up in Chatwise, a teammate
   * it is assigned to, or a pause of the AI (the conversation's `aiPaused`). Those are for your program to weigh.
   *
   * After `SEND_OUTCOME_UNKNOWN` a repeat sends nothing. The message may have been sent, also if the
   * conversation doesn't show it, so let a person decide whether to send it again with a new key.
   *
   * An error is about the last request. If an earlier one got no answer, 401, 403, 404 and 429 don't say
   * that nothing was sent, and with a file no error does while that one is still running. So don't go on with
   * another `idempotencyKey` or API key.
   *
   * Scope: `messages:reply`.
   */
  async reply(conversationId: string, params: SendReplyParams, options: SendReplyOptions): Promise<SendReplyResult> {
    const { idempotencyKey, mediaTimeoutMs, ...rest } = options ?? {};
    checkIdempotencyKey('messages.reply', idempotencyKey);
    const { data } = await this.#request({
      method: 'POST',
      path: path`/v1/conversations/${conversationId}/messages`,
      body: params,
      headers: { 'Idempotency-Key': idempotencyKey },
      repeatAfter: repeatSend,
      pending: { codes: ['MEDIA_PROCESSING', 'MEDIA_BUSY'], timeoutMs: mediaTimeoutMs },
    }, rest);
    return data as SendReplyResult;
  }

  /**
   * Reacts to a message the customer sent on WhatsApp with one emoji, replacing the workspace's reaction on it, or
   * removes the reaction with `emoji: ''`. The answer means WhatsApp accepted it. The customer must have written in
   * the last 24 hours, or it throws a `ConflictError` with the code `REPLY_WINDOW_CLOSED`. On another channel, or on a
   * message that isn't the customer's or is more than 30 days old, it throws a `BadRequestError`. Nothing was sent then.
   *
   * The route recognizes a repeat by `idempotencyKey`: it answers with the first one's result and sends nothing. So
   * this is retried like `messages.reply`. After a timeout, a connection error or a 5xx, call it again with the same key.
   *
   * It is sent for the person who created the key, who must be an admin or owner of the workspace, or it throws a
   * `PermissionDeniedError` with the code `SEND_NOT_PERMITTED`. Reactions count toward the limits of replies.
   *
   * Scope: `messages:reply`.
   */
  async react(conversationId: string, messageId: string, params: ReactToMessageParams, options: ReactToMessageOptions): Promise<ReactToMessageResult> {
    const { idempotencyKey, ...rest } = options ?? {};
    checkIdempotencyKey('messages.react', idempotencyKey);
    const { data } = await this.#request({
      method: 'PUT',
      path: path`/v1/conversations/${conversationId}/messages/${messageId}/reaction`,
      body: params,
      headers: { 'Idempotency-Key': idempotencyKey },
      repeatAfter: repeatSend,
    }, rest);
    return data as ReactToMessageResult;
  }

  /**
   * Sends an approved WhatsApp template by its id. The answer means WhatsApp accepted the message, not
   * that it was delivered, and `from` says which WhatsApp number sent it. To send one by its name, use
   * `whatsappTemplates.send`.
   *
   * Without a `templateId`, or on a channel other than WhatsApp, it throws a `ChatwiseError` and makes no
   * request: the API would answer 400 and send nothing (`TEMPLATE_ID_REQUIRED`, or `CHANNEL_NOT_SUPPORTED` for
   * `INSTAGRAM`).
   *
   * Sending twice sends two messages, so this is retried only after a 429. After anything but a 4xx
   * (a timeout, a connection error, an abort, a 5xx) it may have been sent, even if the conversation
   * doesn't show it, so check before you send again.
   *
   * Scope: `messages:send`.
   */
  async send(params: SendMessageParams, options?: RequestOptions): Promise<SendMessageResult> {
    const channel: string = params?.channel ?? 'WHATSAPP';
    // The API refuses these too, with a 400, so there is no need to ask it.
    if (!params?.templateId) throw new ChatwiseError('messages.send needs a templateId: the API sends nothing without one.');
    if (channel !== 'WHATSAPP') throw new ChatwiseError('messages.send can only send on WHATSAPP: the API sends nothing on another channel.');
    const { data } = await this.#request({ method: 'POST', path: '/v1/messages', body: { ...params, channel } }, options);
    return data as SendMessageResult;
  }
}
