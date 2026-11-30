import { createHmac, timingSafeEqual } from 'node:crypto';
import { types } from 'node:util';
import { ChatwiseError } from './core/errors.js';
import type { KnownWebhookEvent } from './generated/types.js';

/**
 * Not a value that is ever sent: it stands for every type this version doesn't know. It is exported so that
 * TypeScript can name it in the declarations of code that uses an event's `type`.
 */
export declare enum UnknownWebhookEventType {
  Unknown = 'a type this version does not know',
}

/**
 * An event this version doesn't know, as it was sent. Its `type` is the one that was sent. TypeScript
 * can't compare it with one, so write `(event.type as string) === 'the.type'` until you update.
 */
export interface UnknownWebhookEvent {
  id: string;
  type: UnknownWebhookEventType;
  timestamp: string;
  apiVersion: string;
  workspaceId: string;
  data: unknown;
}

/**
 * An event, told apart by its `type`. Handle the types you want and ignore the rest: Chatwise adds
 * events, and they reach you as `UnknownWebhookEvent` until you update.
 */
export type WebhookEvent = KnownWebhookEvent | UnknownWebhookEvent;

/** Request headers: a `Headers` object, or Node's `request.headers`. */
export type WebhookHeaders =
  | { get(name: string): string | null }
  | Readonly<Record<string, string | readonly string[] | undefined>>;

export interface VerifyWebhookOptions {
  /** The request body exactly as received, not parsed: its text or its bytes. */
  payload: string | Uint8Array;
  /** The request's headers. */
  headers: WebhookHeaders;
  /** The endpoint's signing secret (`whsec_…`), or several to accept any of them. */
  secret: string | readonly string[] | undefined;
  /**
   * How far the time of the request may be from this machine's, in seconds, so that a captured request
   * can't be sent again later.
   * @defaultValue 300
   */
  toleranceSeconds?: number | undefined;
  /** The time to compare with instead of now, to test with a recorded request. */
  now?: Date | undefined;
}

/** Why a request is refused. */
export type WebhookVerificationErrorCode =
  /** `webhook-id`, `webhook-timestamp` or `webhook-signature` is missing. */
  | 'missing_header'
  /** `webhook-timestamp` or `webhook-signature` isn't written the way Standard Webhooks writes it. */
  | 'malformed_header'
  /** The request is older than the tolerance, or this machine's clock is fast. */
  | 'timestamp_too_old'
  /** The request is from the future, or this machine's clock is slow. */
  | 'timestamp_too_new'
  /** No signature matches: another secret, a body that was changed or parsed, or not from Chatwise. */
  | 'signature_mismatch'
  /** The signature matches, but the body isn't an event. */
  | 'invalid_payload';

/** The request isn't a valid webhook from Chatwise. Answer 400. */
export class WebhookVerificationError extends ChatwiseError {
  override name = 'WebhookVerificationError';
  readonly code: WebhookVerificationErrorCode;

  constructor(code: WebhookVerificationErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const SECRET_PREFIX = 'whsec_';
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// Mistakes on the receiver's side are plain ChatwiseErrors: answering 400 to them would make Chatwise
// give up on deliveries that are fine, while an unhandled error's 500 makes it try again.

function readSecrets(secret: unknown): Buffer[] {
  const secrets: unknown[] = Array.isArray(secret) ? secret : [secret];
  if (!secrets.length) throw new ChatwiseError('No webhook signing secret. Pass the endpoint\'s as `secret`.');
  return secrets.map((value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new ChatwiseError('No webhook signing secret. Pass the endpoint\'s as `secret`.');
    const encoded = text.slice(SECRET_PREFIX.length);
    const key = text.startsWith(SECRET_PREFIX) && BASE64.test(encoded) ? Buffer.from(encoded, 'base64') : undefined;
    if (!key || key.length < 24 || key.length > 64) {
      throw new ChatwiseError('The webhook signing secret is not valid: it starts with `whsec_`, followed by base64.');
    }
    return key;
  });
}

function readHeader(headers: WebhookHeaders, name: string): string {
  let value: unknown;
  if (typeof headers.get === 'function') {
    value = headers.get(name);
  } else {
    for (const [key, found] of Object.entries(headers)) {
      if (key.toLowerCase() === name) value = Array.isArray(found) && found.length === 1 ? found[0] : found;
    }
  }
  if (Array.isArray(value)) throw new WebhookVerificationError('malformed_header', `The ${name} header was sent more than once.`);
  if (typeof value !== 'string' || !value) throw new WebhookVerificationError('missing_header', `The ${name} header is missing.`);
  return value;
}

/**
 * Checks that a request really comes from Chatwise and returns its event. Throws a
 * `WebhookVerificationError` if it doesn't: answer 400 then. It checks the signature in constant time
 * and that the request isn't old, as Standard Webhooks says to.
 *
 * Pass the body exactly as received. The same event can arrive more than once, with the same `id`.
 */
export function verifyWebhook(options: VerifyWebhookOptions): WebhookEvent {
  if (typeof options !== 'object' || (options as unknown) === null) {
    throw new ChatwiseError('Pass verifyWebhook an object with the request\'s payload and headers, and the secret.');
  }
  const { payload, headers, secret, toleranceSeconds = 300, now } = options;
  const keys = readSecrets(secret);
  // Not instanceof, which refuses bytes from another realm, as tests and sandboxes have them.
  if (typeof payload !== 'string' && !types.isUint8Array(payload)) {
    if (types.isAnyArrayBuffer(payload)) {
      throw new ChatwiseError('payload must be the raw request body, as a string or bytes. Of an ArrayBuffer, pass `new Uint8Array(payload)`.');
    }
    throw new ChatwiseError('payload must be the raw request body, as a string or bytes. It looks parsed: verify the request before anything parses its body.');
  }
  if (typeof headers !== 'object' || headers === null) throw new ChatwiseError('headers must be the request\'s headers.');
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) throw new ChatwiseError('toleranceSeconds must be a number of seconds.');

  const currentTime: unknown = now === undefined ? Date.now() : now instanceof Date && now.getTime();
  if (typeof currentTime !== 'number' || Number.isNaN(currentTime)) throw new ChatwiseError('now must be a valid Date.');

  const id = readHeader(headers, 'webhook-id');
  const timestamp = readHeader(headers, 'webhook-timestamp');
  const signatures = readHeader(headers, 'webhook-signature');

  if (!/^\d{1,12}$/.test(timestamp)) {
    throw new WebhookVerificationError('malformed_header', 'The webhook-timestamp header is not a time in Unix seconds.');
  }
  const age = currentTime / 1000 - Number(timestamp);
  if (age > toleranceSeconds) throw new WebhookVerificationError('timestamp_too_old', `The request is ${Math.round(age)} seconds old.`);
  if (age < -toleranceSeconds) throw new WebhookVerificationError('timestamp_too_new', `The request is from ${Math.round(-age)} seconds in the future.`);

  // `v1,<base64>`, one or more with spaces between. Other versions may be added, so they are skipped.
  const candidates = signatures.split(' ').flatMap((entry) => {
    const match = /^v1,([A-Za-z0-9+/]{43}=)$/.exec(entry);
    return match ? [Buffer.from(match[1]!)] : [];
  });
  if (!candidates.length) {
    throw new WebhookVerificationError('malformed_header', 'The webhook-signature header has no v1 signature.');
  }
  let matches = false;
  for (const key of keys) {
    const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.`).update(payload).digest('base64'));
    // Every candidate is 44 characters, as long as `expected`. No early exit, so that the time tells nothing.
    for (const candidate of candidates) matches = timingSafeEqual(candidate, expected) || matches;
  }
  if (!matches) {
    throw new WebhookVerificationError('signature_mismatch',
      'No signature matches. Check that the secret is this endpoint\'s and that the body is exactly as received, before any parsing.');
  }

  let event: unknown;
  try {
    event = JSON.parse(typeof payload === 'string' ? payload : Buffer.from(payload).toString('utf8'));
  } catch {
    throw new WebhookVerificationError('invalid_payload', 'The body is not JSON.');
  }
  const { id: eventId, type } = (event ?? {}) as { id?: unknown; type?: unknown };
  if (typeof eventId !== 'string' || typeof type !== 'string') {
    throw new WebhookVerificationError('invalid_payload', 'The body is not an event.');
  }
  return event as WebhookEvent;
}
