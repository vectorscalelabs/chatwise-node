import { VERSION } from '../version.js';
import { apiError, APIError, ChatwiseError, ConnectionError, RequestAbortedError, RequestTimeoutError } from './errors.js';

// Only what this package uses of the web APIs, so that its types need neither the DOM's nor Node's.

/** An `AbortSignal`. */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** A `fetch` response. */
export interface ResponseLike {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  /** A `ReadableStream`. An answer without one is read with `text()`, however long it is. */
  readonly body?: unknown;
  text(): Promise<string>;
}

/** A `fetch` function, such as the global one. It receives the API key, in the `Authorization` header. */
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    redirect: 'manual';
    // `any`: the global fetch takes only its own AbortSignal.
    signal: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  },
) => Promise<ResponseLike>;

export interface ChatwiseOptions {
  /** The API key. Without it, the `CHATWISE_API_KEY` environment variable. */
  apiKey?: string | undefined;
  /**
   * Where the API is. It must be https, except on this machine.
   * @defaultValue 'https://api.chatwise.so'
   */
  baseUrl?: string | undefined;
  /**
   * How long one attempt may take, in milliseconds. Waits between attempts don't count.
   * @defaultValue 60000
   */
  timeoutMs?: number | undefined;
  /**
   * How many times to retry what is safe to retry: reads, replies, reactions and creating a template after a 429,
   * a 5xx or a network error; anything else only after a 429, because such a request wasn't carried out.
   * @defaultValue 2
   */
  maxRetries?: number | undefined;
  /** A `fetch` to use instead of the global one. */
  fetch?: FetchLike | undefined;
}

/** Options of a single call. */
export interface RequestOptions {
  /** Aborts the call, including its waits between attempts. */
  signal?: AbortSignalLike | undefined;
  /** How long one attempt may take, in milliseconds. Overrides the client's. */
  timeoutMs?: number | undefined;
  /** How many times to retry what is safe to retry. Overrides the client's. */
  maxRetries?: number | undefined;
}

export interface Operation {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: object | undefined;
  body?: object | undefined;
  headers?: Record<string, string> | undefined;
  /**
   * The route recognizes a repeat, so a request that may have been carried out can be repeated. Says which
   * answers it is repeated after, besides a 429.
   */
  repeatAfter?: (answer: APIError) => boolean;
  /**
   * Codes of answers that say to repeat the request until something is ready, and for how long to. These
   * don't count as retries, and the count starts again after each. Without a time it is a default, or none if
   * the call has no retries.
   */
  pending?: { codes: readonly string[]; timeoutMs: number | undefined };
}

/** Makes a request and returns the body of its answer. */
export type Requester = (operation: Operation, options?: RequestOptions) => Promise<Record<string, unknown>>;

const DEFAULT_BASE_URL = 'https://api.chatwise.so';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_PENDING_TIMEOUT_MS = 600_000;
/** How long to wait before asking again for what isn't ready, if the answer doesn't say, and at least. */
const PENDING_RETRY_MS = 10_000;
const MIN_PENDING_RETRY_MS = 1000;
/** The longest wait setTimeout can hold. A longer one would end at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;
/** Chatwise asks for 60 seconds. A call doesn't wait for much longer than that: it fails instead. */
const MAX_RETRY_AFTER_MS = 90_000;
/** The most that is read of an answer. The API's are far smaller: compressed, a few hundred KB can hold 300 MB. */
const MAX_BODY_BYTES = 33_554_432; // 32 MB. Not a multiplication, which bundlers keep when nothing uses it.
const MAX_ERROR_BODY_BYTES = 1_048_576;
const REDACTED = '[redacted]';

function checkTimeout(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
    throw new ChatwiseError(`timeoutMs must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}.`);
  }
  return value;
}

function checkPendingTimeout(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_TIMEOUT_MS) {
    throw new ChatwiseError(`mediaTimeoutMs must be a whole number of milliseconds from 0 to ${MAX_TIMEOUT_MS}.`);
  }
  return value;
}

function checkRetries(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 10) {
    throw new ChatwiseError('maxRetries must be a whole number from 0 to 10.');
  }
  return value;
}

function checkSignal(signal: AbortSignalLike | undefined): void {
  if (signal !== undefined && (typeof signal !== 'object' || signal === null || typeof signal.addEventListener !== 'function')) {
    throw new ChatwiseError('signal must be an AbortSignal. Of an AbortController, pass its `signal`.');
  }
}

function environmentKey(): string | undefined {
  // Not every runtime has `process`.
  return typeof process === 'undefined' ? undefined : process.env?.CHATWISE_API_KEY;
}

function checkKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ChatwiseError('No API key. Pass `apiKey`, or set the CHATWISE_API_KEY environment variable.');
  }
  const key = value.trim();
  // fetch refuses other characters with an error that quotes the header, and so the key.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new ChatwiseError('The API key has spaces, line breaks or other characters a key can\'t have.');
  }
  return key;
}

function checkBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ChatwiseError('baseUrl is not a valid URL.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new ChatwiseError('baseUrl must be https, or the API key would be sent unencrypted. Only this machine may use http.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ChatwiseError('baseUrl can\'t have a username, password, query or fragment.');
  }
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

/** A path with its ids. An id that would change the path, such as `..`, is refused. */
export function path(strings: TemplateStringsArray, ...ids: string[]): string {
  return strings.reduce((result, part, index) => {
    const id: unknown = ids[index - 1];
    if (typeof id !== 'string') {
      throw new ChatwiseError('An id must be a string. Ids can be larger than a JavaScript number can hold, so keep them as strings.');
    }
    if (!id || id === '.' || id === '..') throw new ChatwiseError('An id can\'t be empty, "." or "..".');
    let encoded: string;
    try {
      encoded = encodeURIComponent(id);
    } catch {
      throw new ChatwiseError('An id can\'t have half of a character in it.');
    }
    return result + encoded + part;
  });
}

function queryString(query: object = {}): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query) as [string, unknown][]) {
    if (value === undefined) continue;
    // Leaving it out would answer with everything, when one conversation's messages were wanted.
    if (value === null) throw new ChatwiseError(`${name} is null. Leave it out, or pass undefined, not to filter by it.`);
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) throw new ChatwiseError(`${name} is not a valid date.`);
      search.set(name, value.toISOString());
    } else if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new ChatwiseError(`${name} is not a whole number JavaScript can hold exactly. Pass ids as strings.`);
    } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      search.set(name, String(value));
    } else {
      throw new ChatwiseError(`${name} must be a string, number, boolean or Date.`);
    }
  }
  const text = search.toString();
  return text && `?${text}`;
}

function serialize(body: object): string {
  try {
    return JSON.stringify(body);
  } catch {
    throw new ChatwiseError('The request can\'t be written as JSON. Pass ids as strings, not as BigInt.');
  }
}

/** `Retry-After` in milliseconds: it is a number of seconds or a date. */
function parseRetryAfter(value: string | null): number | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  // However long: one that isn't read would be a retry right away.
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.min(Math.ceil(Number(text) * 1000), Number.MAX_SAFE_INTEGER);
  // Date.parse reads some numbers as dates too.
  const date = /\bGMT$/.test(text) ? Date.parse(text) : NaN;
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/** The wait an answer asks for, or undefined if it is too long to wait for. */
function askedDelay(retryAfterMs: number): number | undefined {
  // Up to a second more, so that callers limited together don't come back together.
  return retryAfterMs > MAX_RETRY_AFTER_MS ? undefined : Math.ceil(retryAfterMs + Math.random() * 1000);
}

/** How long to wait before retrying after `error`, or undefined not to retry. `attempt` counts from 0. */
function retryDelay(error: unknown, attempt: number, { method, repeatAfter }: Operation): number | undefined {
  if (error instanceof APIError) {
    const again = error.status === 429 || (repeatAfter ? repeatAfter(error) : method === 'GET' && error.status >= 500);
    if (!again) return undefined;
    if (error.retryAfterMs !== undefined) return askedDelay(error.retryAfterMs);
  } else if (!(error instanceof ConnectionError && (method === 'GET' || repeatAfter))) {
    return undefined;
  }
  const backoff = Math.min(8000, 500 * 2 ** attempt);
  return Math.ceil(backoff * (0.75 + Math.random() * 0.25));
}

interface StreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}

/** An answer's text, or undefined if it has more than `maxBytes`. The rest isn't read then. */
async function readText(response: ResponseLike, maxBytes: number, signal: AbortSignal): Promise<string | undefined> {
  const stream = response.body as { locked?: boolean; getReader?: () => StreamReader } | null | undefined;
  // Locked: a custom fetch read it, to log it for example, and answers with a text() of its own.
  if (typeof stream?.getReader !== 'function' || stream.locked) {
    const text = await response.text();
    return text.length > maxBytes ? undefined : text;
  }
  const reader = stream.getReader();
  // Not awaited: a stream that doesn't end its cancellation can't hold the call up.
  const cancel = () => void Promise.resolve().then(() => reader.cancel()).catch(() => undefined);
  signal.addEventListener('abort', cancel);
  try {
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value!.byteLength;
      if (bytes > maxBytes) {
        cancel();
        return undefined;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function aborted(signal: AbortSignalLike): RequestAbortedError {
  return new RequestAbortedError('The request was aborted.', { cause: signal.reason });
}

function sleep(ms: number, signal: AbortSignalLike | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      settle();
    };
    const onAbort = () => finish(() => reject(aborted(signal!)));
    const timer = setTimeout(() => finish(resolve), ms);
    signal?.addEventListener('abort', onAbort);
    if (signal?.aborted) onAbort();
  });
}

/**
 * The function every resource makes its requests with. The key stays in this closure: it is on no
 * object, so printing a client can't show it.
 */
export function createRequester(options: ChatwiseOptions): Requester {
  // A key that is passed by itself would be ignored, for the environment's.
  if (typeof options !== 'object' || (options as unknown) === null) throw new ChatwiseError('Pass the options as an object, such as `{ apiKey }`.');
  const apiKey = checkKey(options.apiKey ?? environmentKey());
  const baseUrl = checkBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
  const defaultTimeoutMs = checkTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const defaultMaxRetries = checkRetries(options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const customFetch = options.fetch;
  if (customFetch !== undefined && typeof customFetch !== 'function') throw new ChatwiseError('fetch must be a function.');

  const encodedKey = encodeURIComponent(apiKey);
  const redact = (value: string) => value.replaceAll(apiKey, REDACTED).replaceAll(encodedKey, REDACTED);

  /** A parsed body without the key, which the JSON may have written with escapes. */
  function redactBody(value: unknown): unknown {
    if (typeof value === 'string') return redact(value);
    if (Array.isArray(value)) return value.map(redactBody);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [redact(name), redactBody(inner)]));
  }

  /** An error from fetch, as a new one with only its message and code. The original can hold the request's headers. */
  function redactedCause(error: unknown, depth = 0): Error | undefined {
    if (typeof error !== 'object' || error === null) return undefined;
    const { name, message, code, cause } = error as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
    const inner = depth < 3 ? redactedCause(cause, depth + 1) : undefined;
    const copy = new Error(typeof message === 'string' ? redact(message) : '', inner && { cause: inner });
    if (typeof name === 'string') copy.name = redact(name);
    return typeof code === 'string' ? Object.assign(copy, { code: redact(code) }) : copy;
  }

  function connectionError(error: unknown, method: string, requestPath: string): ConnectionError {
    const cause = redactedCause(error);
    const detail = (cause?.cause as Error | undefined)?.message || cause?.message;
    return new ConnectionError(`No complete answer from Chatwise to ${method} ${requestPath}${detail ? `: ${detail}` : ''}`, cause && { cause });
  }

  function parse(text: string): { body: unknown; isJson: boolean } {
    try {
      return { body: JSON.parse(text), isJson: true };
    } catch {
      return { body: text.slice(0, 1000), isJson: false };
    }
  }

  async function attempt(
    { method, headers }: Operation,
    requestPath: string,
    url: string,
    body: string | undefined,
    timeoutMs: number,
    signal: AbortSignalLike | undefined,
  ) {
    if (signal?.aborted) throw aborted(signal);

    const controller = new AbortController();
    let interruption: ChatwiseError | undefined;
    let interrupt!: (error: ChatwiseError) => void;
    // Raced against fetch, so that a fetch that ignores its signal can't outlast the timeout.
    const interrupted = new Promise<never>((_, reject) => {
      interrupt = (error) => {
        interruption ??= error;
        reject(error);
        controller.abort();
      };
    });
    interrupted.catch(() => undefined);
    const onAbort = () => interrupt(aborted(signal!));
    const timer = setTimeout(
      () => interrupt(new RequestTimeoutError(`Chatwise didn't answer ${method} ${requestPath} within ${timeoutMs} ms.`)),
      timeoutMs,
    );

    try {
      signal?.addEventListener('abort', onAbort);
      const send = async () => {
        const response = await (customFetch ?? (globalThis.fetch as unknown as FetchLike))(url, {
          method,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'User-Agent': `chatwise-node/${VERSION}`,
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
            ...headers,
          },
          ...(body !== undefined && { body }),
          // Following a redirect could send the key elsewhere, or a POST twice. The API has none. (Node's
          // fetch itself repeats a request after a 421, which says that it wasn't processed.)
          redirect: 'manual',
          signal: controller.signal,
        });
        const { status } = response;
        const maxBytes = status >= 200 && status < 300 ? MAX_BODY_BYTES : MAX_ERROR_BODY_BYTES;
        return { status, retryAfter: response.headers.get('retry-after'), text: await readText(response, maxBytes, controller.signal) };
      };
      return await Promise.race([send(), interrupted]);
    } catch (error) {
      // By identity: fetch can throw one of this package's errors, with the key in it or a status that
      // would be retried.
      if (interruption !== undefined && error === interruption) throw error;
      throw connectionError(error, method, requestPath);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return async function request(operation, options) {
    const { signal, timeoutMs, maxRetries } = options ?? {};
    checkSignal(signal);
    const { method, pending } = operation;
    // For errors, which can show it.
    const requestPath = redact(operation.path);
    const timeout = timeoutMs === undefined ? defaultTimeoutMs : checkTimeout(timeoutMs);
    const retries = maxRetries === undefined ? defaultMaxRetries : checkRetries(maxRetries);
    const patience = pending?.timeoutMs === undefined ? retries && DEFAULT_PENDING_TIMEOUT_MS : checkPendingTimeout(pending.timeoutMs);
    const url = baseUrl + operation.path + queryString(operation.query);
    const requestBody = operation.body && serialize(operation.body);

    // Not the time of day, which can be set back.
    const until = performance.now() + patience;
    for (let failures = 0; ;) {
      try {
        const { status, retryAfter, text } = await attempt(operation, requestPath, url, requestBody, timeout, signal);
        if (status >= 200 && status < 300) {
          if (text === undefined) {
            throw new ConnectionError(`Chatwise answered ${status} to ${method} ${requestPath}, but with more than the API answers.`);
          }
          const { body, isJson } = parse(text);
          if (isJson && typeof body === 'object' && body !== null && 'data' in body) return body as Record<string, unknown>;
          // It was carried out, or it seems so. The answer is cut off, or not from the API.
          throw new ConnectionError(`Chatwise answered ${status} to ${method} ${requestPath}, but the answer is incomplete or not the API's.`);
        }
        const { body } = parse(redact(text ?? ''));
        throw apiError({ status, method, path: requestPath, body: redactBody(body), retryAfterMs: parseRetryAfter(retryAfter) });
      } catch (error) {
        let delay: number | undefined;
        if (error instanceof APIError && error.code !== undefined && pending?.codes.includes(error.code)) {
          delay = askedDelay(Math.max(error.retryAfterMs ?? PENDING_RETRY_MS, MIN_PENDING_RETRY_MS));
          if (delay !== undefined && performance.now() + delay > until) delay = undefined;
          failures = 0;
        } else if (failures < retries) {
          delay = retryDelay(error, failures, operation);
          failures += 1;
        }
        if (delay === undefined) throw error;
        await sleep(delay, signal);
      }
    }
  };
}
