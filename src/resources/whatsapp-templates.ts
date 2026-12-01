import { ChatwiseError } from '../core/errors.js';
import { path, type RequestOptions, type Requester } from '../core/http.js';
import { list, type PagePromise } from '../core/pagination.js';
import type {
  CreateWhatsappTemplateParams,
  ListWhatsappTemplatesParams,
  SendWhatsappTemplateParams,
  SendWhatsappTemplateResult,
  WhatsappTemplate,
} from '../generated/types.js';

export interface CreateWhatsappTemplateOptions extends RequestOptions {
  /**
   * A key you choose for this template, 1 to 128 letters, digits, dots, underscores, hyphens or colons.
   * Use the same one, with the same template, when you repeat the call: you get the same template back.
   * Without it, two identical submissions count as a repeat too.
   */
  idempotencyKey?: string | undefined;
}

/** WhatsApp message templates. */
export class WhatsappTemplates {
  readonly #request: Requester;

  /** @internal */
  constructor(request: Requester) {
    this.#request = request;
  }

  /**
   * Lists the workspace's WhatsApp templates, newest first, with the variables and buttons each takes.
   *
   * Scope: `templates:read`.
   */
  list(params: ListWhatsappTemplatesParams = {}, options?: RequestOptions): PagePromise<WhatsappTemplate> {
    return list(this.#request, () => '/v1/whatsapp/templates', params, options);
  }

  /**
   * Reads one WhatsApp template. After creating one, poll it until `status` is no longer `PENDING`.
   * `sendable` then says whether it can be sent.
   *
   * Scope: `templates:read`.
   */
  async get(templateId: string, options?: RequestOptions): Promise<WhatsappTemplate> {
    const { data } = await this.#request({ method: 'GET', path: path`/v1/whatsapp/templates/${templateId}` }, options);
    return data as WhatsappTemplate;
  }

  /**
   * Creates a WhatsApp template and submits it to Meta for review. The route recognizes a repeat, by
   * `idempotencyKey` or by the template itself, so this is retried like a read. Only an answer with a
   * `code` isn't. `TEMPLATE_SUBMISSION_IN_PROGRESS`, which a retry can end with, and
   * `TEMPLATE_SUBMISSION_UNCONFIRMED` mean to repeat the call later, with the same key and template.
   *
   * Scope: `templates:write`.
   */
  async create(params: CreateWhatsappTemplateParams, options?: CreateWhatsappTemplateOptions): Promise<WhatsappTemplate> {
    const { idempotencyKey, ...rest } = options ?? {};
    if (idempotencyKey !== undefined && !/^[\x21-\x7e]+$/.test(idempotencyKey)) {
      throw new ChatwiseError('idempotencyKey must be 1 to 128 letters, digits, dots, underscores, hyphens or colons.');
    }
    const { data } = await this.#request({
      method: 'POST',
      path: '/v1/whatsapp/templates',
      body: params,
      headers: idempotencyKey === undefined ? undefined : { 'Idempotency-Key': idempotencyKey },
      // An answer with a code says what to do about a template that was submitted, such as to wait for
      // Meta. Asking again right away would only replace it with "already in progress".
      repeatAfter: ({ status, code }) => status >= 500 && code === undefined,
    }, rest);
    return data as WhatsappTemplate;
  }

  /**
   * Sends an approved WhatsApp template by its name. The answer means WhatsApp accepted the message,
   * not that it was delivered. To send one by its id, use `messages.send`.
   *
   * Sending twice sends two messages, so this is retried only after a 429. After anything but a 4xx
   * (a timeout, a connection error, an abort, a 5xx) it may have been sent, even if the conversation
   * doesn't show it, so check before you send again.
   *
   * Scope: `messages:send`.
   */
  async send(params: SendWhatsappTemplateParams, options?: RequestOptions): Promise<SendWhatsappTemplateResult> {
    const { data } = await this.#request({ method: 'POST', path: '/v1/template/whatsapp', body: params }, options);
    return data as SendWhatsappTemplateResult;
  }
}
