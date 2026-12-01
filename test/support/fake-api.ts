import { Chatwise, type ChatwiseOptions, type FetchLike } from '@chatwise/node';

/** Made up. */
export const API_KEY = 'cw_test_madeUpKeyForTests-000_NotARealOne';

export interface SentRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

export interface Answer {
  status?: number;
  headers?: Record<string, string>;
  /** An object is sent as JSON, a string as it is. */
  body?: unknown;
}

type Answering = Answer | Error | ((request: SentRequest) => Answer | Error | Promise<Answer | Error>);

export function answer({ status = 200, headers = {}, body = {} }: Answer): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

/**
 * A client whose requests get these answers, in order, the last one over and over. An Error is a
 * network failure.
 */
export function fakeApi(answers: Answering | Answering[], options: Omit<ChatwiseOptions, 'fetch'> = {}) {
  const queue = Array.isArray(answers) ? [...answers] : [answers];
  const requests: SentRequest[] = [];
  const fetch: FetchLike = async (url, init) => {
    const request: SentRequest = {
      method: init.method, url: new URL(url), headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body),
    };
    requests.push(request);
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    const result = typeof next === 'function' ? await next(request) : next;
    if (result instanceof Error) throw result;
    return answer(result);
  };
  return { client: new Chatwise({ apiKey: API_KEY, fetch, ...options }), requests };
}

/** What a call throws. Fails if it doesn't. */
export async function thrown(call: Promise<unknown> | (() => unknown)): Promise<Error> {
  try {
    await (typeof call === 'function' ? call() : call);
  } catch (error) {
    return error as Error;
  }
  throw new Error('Nothing was thrown');
}

/**
 * Runs `body` with waits that end at once, and returns how long each was meant to take, in order.
 * performance.now() says that they were waited, and that nothing else took any time.
 */
export async function withoutWaiting(body: () => Promise<unknown>, ignore = 60_000): Promise<number[]> {
  const waits: number[] = [];
  const original = globalThis.setTimeout;
  const { now } = performance;
  let time = performance.now();
  performance.now = () => time;
  globalThis.setTimeout = ((callback: () => void, ms = 0) => {
    // The request's own timeout, which isn't a wait.
    if (ms === ignore) return original(callback, ms);
    waits.push(ms);
    return original(() => { time += ms; callback(); }, 0);
  }) as typeof globalThis.setTimeout;
  try {
    await body();
  } finally {
    globalThis.setTimeout = original;
    performance.now = now;
  }
  return waits;
}
