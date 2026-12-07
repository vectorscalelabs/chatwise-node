/** The base of every error this package throws. */
export class ChatwiseError extends Error {
  // Written out in each class, because minifiers rename classes.
  override name = 'ChatwiseError';
}

/** What was wrong with one field of a request. */
export interface FieldError {
  /** The field, such as `body.name` or `query.limit`, or the name of the value that was refused, such as `url`. */
  path: string;
  message: string;
}

/** What an `APIError` is made of. */
export interface APIErrorDetails {
  status: number;
  method: string;
  path: string;
  /** The parsed body, or its text when it isn't JSON. */
  body: unknown;
  retryAfterMs?: number | undefined;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

function readFieldErrors(body: Record<string, unknown>): FieldError[] {
  if (Array.isArray(body.errors)) {
    return body.errors.flatMap((entry: { path?: unknown; message?: unknown } | null) =>
      typeof entry?.path === 'string' && typeof entry.message === 'string' ? [{ path: entry.path, message: entry.message }] : []);
  }
  const field = text(body.field);
  return field ? [{ path: field, message: text(body.message) ?? '' }] : [];
}

/** Chatwise answered with an error. Each status has a subclass. */
export class APIError extends ChatwiseError {
  override name = 'APIError';
  /** The HTTP status. */
  readonly status: number;
  /** A code to check in your program, such as `TEMPLATE_EXISTS`, when the error has one. */
  readonly code: string | undefined;
  /** What was wrong with which field, when the API says so. */
  readonly fieldErrors: readonly FieldError[];
  /** Quote it when you contact support. Only some 500s have one. */
  readonly errorId: string | undefined;
  /** How long the API asks to wait before another request, in milliseconds. From `Retry-After`. */
  readonly retryAfterMs: number | undefined;
  readonly method: string;
  /** The path of the request, without its query. */
  readonly path: string;
  /** The parsed body of the response, or its text when it wasn't JSON. */
  readonly body: unknown;

  constructor({ status, method, path, body, retryAfterMs }: APIErrorDetails) {
    const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const fieldErrors = readFieldErrors(fields);
    let message = text(fields.message) ?? `Chatwise answered ${status} to ${method} ${path}`;
    if (Array.isArray(fields.errors) && fieldErrors.length) {
      message += ` (${fieldErrors.map((error) => `${error.path}: ${error.message}`).join('; ')})`;
    }
    super(message);
    this.status = status;
    this.code = text(fields.code);
    this.fieldErrors = fieldErrors;
    this.errorId = text(fields.errorId);
    this.retryAfterMs = retryAfterMs;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

/** 400: a parameter, field, cursor or id is invalid. `fieldErrors` says which. */
export class BadRequestError extends APIError {
  override name = 'BadRequestError';
}
/**
 * 401: the API key is missing, invalid, expired or revoked. With the message `Invalid API key`, Chatwise
 * couldn't check the key: try again.
 */
export class AuthenticationError extends APIError {
  override name = 'AuthenticationError';
}
/** 402: sending is paused for the workspace, or its subscription needs attention. */
export class PaymentRequiredError extends APIError {
  override name = 'PaymentRequiredError';
}
/**
 * 403: the key lacks a scope, WhatsApp has to be reconnected (`code` is `WHATSAPP_REAUTH_REQUIRED`), or the
 * person who created the key may not send replies or reactions (`SEND_NOT_PERMITTED`), pause the AI
 * (`AI_PAUSE_NOT_PERMITTED`) or make other changes (`CHANGE_NOT_PERMITTED`) any more.
 */
export class PermissionDeniedError extends APIError {
  override name = 'PermissionDeniedError';
}
/** 404: it doesn't exist in the key's workspace. */
export class NotFoundError extends APIError {
  override name = 'NotFoundError';
}
/**
 * 409: it conflicts with an earlier request, or with how things are now. `code` says how, such as `REPLY_WINDOW_CLOSED`,
 * or `CONVERSATION_CHANGED`, `CONTEXT_CONFLICT` and `AUTOMATION_CHANGED` when something changed since you read it.
 */
export class ConflictError extends APIError {
  override name = 'ConflictError';
}
/**
 * 409 with the code `REPLY_OWNERSHIP_CHANGED`, which the API doesn't answer with any more. Since December 2026 a
 * reply is sent whoever else is in the conversation: an AI agent the workspace set up in Chatwise, a teammate, or a
 * pause of the AI. So nothing throws this now. It is still exported, so that code which checks for it compiles.
 *
 * @deprecated The API no longer refuses a reply with `REPLY_OWNERSHIP_CHANGED`. Remove the checks for it. To leave
 * a conversation to a teammate or an AI agent, read its `aiPaused`.
 */
export class ReplyOwnershipChangedError extends ConflictError {
  override name = 'ReplyOwnershipChangedError';
}
/** 413: the request body is larger than 100 KB. */
export class PayloadTooLargeError extends APIError {
  override name = 'PayloadTooLargeError';
}
/** 422: the channel refused a reply, or its file can't be downloaded or sent. `code` says which. This request sent nothing. */
export class UnprocessableEntityError extends APIError {
  override name = 'UnprocessableEntityError';
}
/** 429: too many requests with this key, or too many replies or files. Wait `retryAfterMs`. */
export class RateLimitError extends APIError {
  override name = 'RateLimitError';
}
/**
 * 5xx: something failed or is busy in Chatwise or at the channel, or WhatsApp refused a template. The request
 * may have been carried out. `SEND_OUTCOME_UNKNOWN` is one, and it must not be sent again with a new key by itself.
 */
export class ServerError extends APIError {
  override name = 'ServerError';
}

/** There was no complete answer: the network failed, or the answer was cut off. The request may have been carried out. */
export class ConnectionError extends ChatwiseError {
  override name = 'ConnectionError';
}
/** An attempt took longer than `timeoutMs`. The request may have been carried out. */
export class RequestTimeoutError extends ConnectionError {
  override name = 'RequestTimeoutError';
}
/** Your `signal` aborted the request. The request may have been carried out. `cause` is the signal's reason. */
export class RequestAbortedError extends ChatwiseError {
  override name = 'RequestAbortedError';
}

export function apiError(details: APIErrorDetails): APIError {
  switch (details.status) {
    case 400: return new BadRequestError(details);
    case 401: return new AuthenticationError(details);
    case 402: return new PaymentRequiredError(details);
    case 403: return new PermissionDeniedError(details);
    case 404: return new NotFoundError(details);
    case 409: {
      const { code } = typeof details.body === 'object' && details.body !== null ? (details.body as Record<string, unknown>) : {};
      // The API doesn't answer with this code any more. Kept, so that the deprecated class still means what it did.
      return code === 'REPLY_OWNERSHIP_CHANGED' ? new ReplyOwnershipChangedError(details) : new ConflictError(details);
    }
    case 413: return new PayloadTooLargeError(details);
    case 422: return new UnprocessableEntityError(details);
    case 429: return new RateLimitError(details);
    default: return details.status >= 500 ? new ServerError(details) : new APIError(details);
  }
}
