import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, request, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { transform } from 'esbuild';
import { API_KEY } from './support/fake-api.js';
import { errors, operation, operations, problems, read, ROOT, spec } from './support/spec.js';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');

// Inside the package, so that '@chatwise/node' is the built package, as it is for its users.
const FOLDER = path.join(ROOT, '.tmp/docs');
const SECRET = `whsec_${Buffer.from('made-up-secret-for-tests-only-00').toString('base64')}`;

interface Program { name: string; code: string; kind: 'script' | 'server' | 'route' | 'commonjs' }

function kindOf(code: string): Program['kind'] {
  if (/\brequire\(/.test(code)) return 'commonjs';
  if (/export async function POST/.test(code)) return 'route';
  return /\.listen\(|\bserve\(/.test(code) ? 'server' : 'script';
}

/** The fenced blocks of a Markdown file. */
function blocks(file: string): { language: string; code: string; line: number }[] {
  const text = read(file);
  return [...text.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((match) =>
    ({ language: match[1]!, code: match[2]!, line: text.slice(0, match.index).split('\n').length }));
}

const snippets: Program[] = blocks('README.md').filter(({ language }) => language === 'ts' || language === 'js')
  .map(({ code, line }) => ({ name: `README.md:${line}`, code, kind: kindOf(code) }));
const examples: Program[] = readdirSync(path.join(ROOT, 'examples')).filter((file) => file.endsWith('.ts'))
  .map((file) => ({ name: `examples/${file}`, code: read(`examples/${file}`), kind: kindOf(read(`examples/${file}`)) }));
const programs = [...snippets, ...examples];

interface Call { operationId: string; search: string; body?: unknown; idempotencyKey?: string }
const children = new Set<ReturnType<typeof fork>>();
const called = new Set<string>();
const fileOf = ({ name, kind }: Program) => path.join(FOLDER, `${name.replace(/\W+/g, '-')}.${kind === 'commonjs' ? 'cjs' : 'ts'}`);

function start(program: Program, env: Record<string, string> = {}) {
  const file = program.kind === 'commonjs' ? fileOf(program) : fileOf(program).replace(/ts$/, 'mjs');
  const child = fork(file, {
    cwd: ROOT, silent: true, execArgv: ['--import', pathToFileURL(path.join(ROOT, 'test/support/preload.mjs')).href],
    env: { NODE_ENV: 'development', PATH: process.env.PATH ?? '', CHATWISE_API_KEY: API_KEY, CHATWISE_WEBHOOK_SECRET: SECRET, ...env },
  });
  children.add(child);
  let output = '';
  child.stdout!.on('data', (chunk) => { output += chunk; });
  child.stderr!.on('data', (chunk) => { output += chunk; });
  const calls: Call[] = [];
  let onPort: (port: number) => void;
  const port = new Promise<number>((resolve) => { onPort = resolve; });
  child.on('message', (message: Call & { port?: number }) => {
    if (message.port) onPort(message.port);
    else calls.push(message);
  });
  const ended = new Promise<number | null>((resolve) => child.on('close', (code) => { children.delete(child); resolve(code); }));
  return { child, calls, port, ended, output: () => output };
}

/** Waits for what a server does after it answered. */
async function until(condition: () => boolean, what: string) {
  for (let count = 0; !condition(); count++) {
    assert.ok(count < 300, what);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const sign = (body: string | Buffer, timestamp: number, id = 'evt_1') =>
  `v1,${createHmac('sha256', Buffer.from(SECRET.slice(6), 'base64')).update(`${id}.${timestamp}.`).update(body).digest('base64')}`;

/** Sends a receiver everything it has to get right. */
async function checkReceiver(post: (body: string, headers: Record<string, string>) => Promise<{ status: number; text: string }>) {
  const now = Math.floor(Date.now() / 1000);
  const headers = (body: string, timestamp = now) => ({
    'content-type': 'application/json', 'webhook-id': 'evt_1', 'webhook-timestamp': String(timestamp), 'webhook-signature': sign(body, timestamp),
  });
  const event = spec.webhooks['message.received'].post.requestBody.content['application/json'].example;

  // As Chatwise writes it, and in a way that no parser writes back.
  for (const body of [JSON.stringify(event), JSON.stringify(event, null, 3), `${JSON.stringify(event).replace('Jordan Example', 'Zoë \\u00e9 👋')} \n`]) {
    assert.deepEqual(await post(body, headers(body)), { status: 204, text: '' });
  }
  const large = JSON.stringify({ ...event, data: { ...event.data, message: { ...event.data.message, text: 'é'.repeat(125_000) } } });
  assert.ok(Buffer.byteLength(large) > 250_000 && Buffer.byteLength(large) <= 262_144);
  assert.deepEqual(await post(large, headers(large)), { status: 204, text: '' });

  const body = JSON.stringify(event);
  // Every event, and one that is not known yet.
  const all = Object.values<any>(spec.webhooks).map((webhook) => webhook.post.requestBody.content['application/json'].example); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.ok(all.length >= 7);
  for (const other of [...all, { id: 'evt_1', type: 'something.new', data: {} }]) {
    const text = JSON.stringify(other);
    assert.equal((await post(text, headers(text))).status, 204, other.type);
  }
  assert.deepEqual(await post(body.replace('blue', 'read'), headers(body)), { status: 400, text: 'signature_mismatch' });
  assert.deepEqual(await post(body, headers(body, now - 400)), { status: 400, text: 'timestamp_too_old' });
  // What anyone can send. It must not look like an error of the receiver's.
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/octet-stream']) {
    assert.deepEqual(await post('a=b', { 'content-type': type }), { status: 400, text: 'missing_header' });
  }
  assert.deepEqual(await post('', {}), { status: 400, text: 'missing_header' });
  const { 'webhook-signature': _signature, ...unsigned } = headers(body);
  assert.deepEqual(await post(body, unsigned), { status: 400, text: 'missing_header' });
}

describe('every snippet and example', () => {
  before(async () => {
    rmSync(FOLDER, { recursive: true, force: true });
    mkdirSync(FOLDER, { recursive: true });
    for (const program of programs) {
      const file = fileOf(program);
      writeFileSync(file, program.kind === 'script' && !/^import/m.test(program.code) ? `export {};\n${program.code}` : program.code);
      if (program.kind !== 'commonjs') writeFileSync(file.replace(/ts$/, 'mjs'), (await transform(program.code, { loader: 'ts', format: 'esm', target: 'node20' })).code);
    }
  });
  after(() => children.forEach((child) => child.kill('SIGKILL')));

  it('there are some', () => {
    assert.ok(snippets.length >= 15 && examples.length >= 8);
    assert.deepEqual([...new Set(programs.map(({ kind }) => kind))].sort(), ['commonjs', 'route', 'script', 'server']);
    const languages = new Set(blocks('README.md').map(({ language }) => language));
    assert.deepEqual([...languages].sort(), ['bash', 'js', 'ts']);
    assert.deepEqual(blocks('README.md').filter(({ language }) => language === 'bash').map(({ code }) => code.trim()), ['npm install @chatwise/node']);
  });

  it('compiles', () => {
    const files = programs.filter(({ kind }) => kind !== 'commonjs').map(fileOf);
    const program = ts.createProgram(files, {
      strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noUnusedLocals: true, exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, skipLibCheck: true, types: ['node'], lib: ['lib.es2022.d.ts'],
    });
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(({ file, start, messageText }) =>
      `${path.basename(file?.fileName ?? '')}: ${ts.flattenDiagnosticMessageText(messageText, '\n')} at ${file?.text.slice(start ?? 0, (start ?? 0) + 50)}`), []);
  });

  for (const program of programs.filter(({ kind }) => kind === 'script' || kind === 'commonjs')) {
    it(`${program.name} runs`, async () => {
      const { ended, calls, output } = start(program);
      assert.equal(await ended, 0, output());
      if (/new Chatwise/.test(program.code)) assert.ok(calls.length, 'it called the API');
      if (/console\.log/.test(program.code)) assert.ok(output().trim(), 'it wrote something');
      assert.ok(!/undefined|\[object Object\]|NaN/.test(output()), output());
      assert.ok(!output().includes(API_KEY));
      for (const { operationId, body, search, idempotencyKey } of calls) {
        called.add(operationId);
        const { body: schema, parameters } = operation(operationId);
        if (schema) assert.equal(problems(schema, body), null);
        const header = parameters.find(({ name }) => name === 'Idempotency-Key');
        if (header && (header.required || idempotencyKey !== undefined)) assert.equal(problems(header.schema, idempotencyKey), null, idempotencyKey);
        for (const [name, value] of new URLSearchParams(search)) {
          const parameter = parameters.find((one) => one.name === name);
          assert.ok(parameter, `${operationId} has no ${name}`);
          assert.equal(problems(parameter.schema, parameter.schema.type === 'integer' ? Number(value) : value), null, `${name}=${value}`);
        }
      }
    });
  }

  describe('examples/reply.ts', () => {
    const example = examples.find(({ name }) => name === 'examples/reply.ts')!;
    const LATER = new Set(['KEY_UNCHECKED', 'MEDIA_DOWNLOAD_FAILED', 'SEND_IN_PROGRESS', 'MEDIA_PROCESSING', 'MEDIA_BUSY', 'RATE_LIMITED', 'REPLY_RATE_LIMITED', 'REPLY_SERVER_ERROR']);
    // Later, but not repeated by messages.reply itself.
    const REPEATED = new Set([...LATER].filter((name) => !['KEY_UNCHECKED', 'MEDIA_DOWNLOAD_FAILED'].includes(name)));
    const answers = errors(operation('sendReply'));

    for (const { status, name, body } of answers.filter((answer) => !REPEATED.has(answer.name))) {
      it(`says what to do after ${name}, and sends nothing more`, async () => {
        const { ended, calls, output } = start(example, { EXAMPLE_ANSWERS: JSON.stringify([{ status, body }]) });
        assert.equal(await ended, 1, output());
        assert.equal(calls.length, 1);
        const outcome = name === 'SEND_OUTCOME_UNKNOWN' ? 'may have been sent' : LATER.has(name) ? 'call again later' : 'refused';
        assert.match(output(), new RegExp(`^Not done: ${outcome}\\.$`, 'm'));
        assert.ok(output().includes(body.message), output());
      });
    }

    // Without its retries, which wait in real time.
    for (const { status, name, body } of answers.filter((answer) => REPEATED.has(answer.name))) {
      it(`says to call again after ${name}`, async () => {
        const once = { ...example, name: `reply-once-${name}`, code: example.code.replace('new Chatwise()', 'new Chatwise({ maxRetries: 0 })') };
        assert.notEqual(once.code, example.code);
        writeFileSync(fileOf(once).replace(/ts$/, 'mjs'), (await transform(once.code, { loader: 'ts', format: 'esm', target: 'node20' })).code);
        const { ended, calls, output } = start(once, { EXAMPLE_ANSWERS: JSON.stringify([{ status, body }]) });
        assert.equal(await ended, 1, output());
        assert.equal(calls.length, 1);
        assert.match(output(), /^Not done: call again later\.$/m);
      });
    }

    it('covers every error the route has', () => assert.deepEqual([...LATER].filter((name) => !answers.some((answer) => answer.name === name)), []));
  });

  it('examples/download-files.ts waits for what is being copied, and says what is gone', async () => {
    const example = examples.find(({ name }) => name === 'examples/download-files.ts')!;
    const message = operation('getMessage').responses['200'].content['application/json'].example;
    const [file] = operation('listMessageFiles').responses['200'].content['application/json'].example.data;
    const without = { ...file, mimeType: null, size: null, url: null, urlExpiresAt: null };
    const listed = (...data: unknown[]) => ({ status: 200, body: { data } });
    for (const [attachment, lists, written] of [
      ['image', [listed({ ...without, status: 'pending' }), listed(file)], /^3f1c9a5be07d42a68c1e9b70: invoice\.pdf, 7 bytes$/m],
      ['story_mention', [listed(), listed({ ...file, name: null })], /: document, 7 bytes$/m],
      ['image', [listed(file, { ...without, id: 'b', type: 'image', status: 'unavailable' })], /^image: unavailable$/m],
      ['image', [listed()], /^$/],
    ] as const) {
      const read = { status: 200, body: { data: { ...message.data, attachments: [{ type: attachment, mediaId: null }] } } };
      const { ended, calls, output } = start(example, { EXAMPLE_ANSWERS: JSON.stringify([read, ...lists]) });
      assert.equal(await ended, 0, output());
      assert.match(output(), written);
      assert.deepEqual(calls.map(({ operationId }) => operationId), ['getMessage', ...lists.map(() => 'listMessageFiles')]);
    }
  });

  it('examples/hand-over.ts pauses the AI unless someone did, and says when the key\'s creator may not', async () => {
    const example = examples.find(({ name }) => name === 'examples/hand-over.ts')!;
    const conversation = operation('getConversation').responses['200'].content['application/json'].example;
    const refusal = errors(operation('pauseConversationAi')).find(({ name }) => name === 'AI_PAUSE_NOT_PERMITTED')!;
    for (const [answers, called, code, written] of [
      [[], ['getConversation', 'pauseConversationAi'], 0, /^Left to a person until 2026-11-12T10:31:02\.000Z\.$/m],
      [[{ status: 200, body: { data: { ...conversation.data, aiPaused: true, aiPausedUntil: null } } }], ['getConversation'], 0, /^Paused already, until someone resumes it\.$/m],
      [[{ status: 200, body: conversation }, { status: refusal.status, body: refusal.body }], ['getConversation', 'pauseConversationAi'], 1, /no longer an admin or owner/],
    ] as const) {
      const { ended, calls, output } = start(example, { EXAMPLE_ANSWERS: JSON.stringify(answers) });
      assert.equal(await ended, code, output());
      assert.match(output(), written);
      assert.deepEqual(calls.map(({ operationId }) => operationId), called);
    }
  });

  for (const program of programs.filter(({ kind }) => kind === 'server')) {
    it(`${program.name} receives webhooks`, async () => {
      const { child, port, output, ended } = start(program);
      const url = `http://127.0.0.1:${await port}/webhooks/chatwise`;
      await checkReceiver(async (body, headers) => {
        const response = await fetch(url, { method: 'POST', body, headers });
        return { status: response.status, text: await response.text() };
      });

      // Too much, with and without a Content-Length. Express takes the rest without keeping it and then
      // answers. Hono answers at once and closes the connection, which the rest would get in the way of.
      const isHono = program.code.includes("from 'hono'");
      // Without keepAlive Node asks for the connection to be closed, and every server does.
      const agent = new Agent({ keepAlive: true });
      for (const [headers, length] of [[{ 'content-length': String(400 * 1024) }, isHono ? 0 : 400 * 1024], [{ 'transfer-encoding': 'chunked' }, 300 * 1024 + 1]] as const) {
        const tooMuch = request(url, { method: 'POST', agent, headers: { 'content-type': 'application/json', ...headers } });
        const answer = once(tooMuch, 'response', { signal: AbortSignal.timeout(5000) }) as Promise<[IncomingMessage]>;
        tooMuch.flushHeaders();
        if (length) tooMuch.write('a'.repeat(length));
        if (!isHono) tooMuch.end();
        const [response] = await answer;
        assert.equal(response.statusCode, 413);
        if (isHono) assert.equal(response.headers.connection, 'close');
        tooMuch.on('error', () => undefined).destroy();
      }
      agent.destroy();
      // As much as Chatwise sends, without a Content-Length.
      const now = Math.floor(Date.now() / 1000);
      const body = `{"id":"evt_1","type":"something.new","data":"${'a'.repeat(250_000)}"}`;
      const chunked = { method: 'POST', duplex: 'half', body: new Blob([body]).stream(), headers: { 'webhook-id': 'evt_1', 'webhook-timestamp': String(now), 'webhook-signature': sign(body, now) } };
      assert.equal((await fetch(url, chunked as RequestInit)).status, 204);
      await until(() => /New message in conversation 1234/.test(output()), 'it handled the event');
      child.kill();
      await ended;
    });

    it(`${program.name} answers 500, and not 400, when it has no secret`, async () => {
      const { child, port, output, ended } = start(program, { CHATWISE_WEBHOOK_SECRET: '' });
      const response = await fetch(`http://127.0.0.1:${await port}/webhooks/chatwise`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
      assert.equal(response.status, 500);
      await response.text();
      await until(() => /No webhook signing secret/.test(output()), 'it logs why');
      child.kill();
      await ended;
    });
  }

  for (const program of programs.filter(({ kind }) => kind === 'route')) {
    it(`${program.name} receives webhooks`, async () => {
      const { POST } = await import(pathToFileURL(fileOf(program).replace(/ts$/, 'mjs')).href) as { POST(request: Request): Promise<Response> };
      const log = console.log;
      console.log = () => {};
      process.env.CHATWISE_WEBHOOK_SECRET = SECRET;
      try {
        await checkReceiver(async (body, headers) => {
          const response = await POST(new Request('https://example.com/webhooks/chatwise',
            { method: 'POST', body, headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) } }));
          return { status: response.status, text: await response.text() };
        });
      } finally {
        console.log = log;
        delete process.env.CHATWISE_WEBHOOK_SECRET;
      }
      const tooMuch = new Request('https://example.com', { method: 'POST', body: '{}', headers: { 'content-length': String(300 * 1024 + 1) } });
      assert.equal((await POST(tooMuch)).status, 413);
      assert.equal(tooMuch.bodyUsed, false, 'it read nothing of it');
      await assert.rejects(POST(new Request('https://example.com', { method: 'POST', body: '{}' })), { name: 'ChatwiseError', message: /No webhook signing secret/ });
    });
  }

  it('together they call every operation', () => {
    assert.deepEqual(operations.map(({ operationId }) => operationId).filter((operationId) => !called.has(operationId)), []);
  });
});

describe('the README', () => {
  const readme = read('README.md');

  for (const name of ['express', 'next-route', 'hono']) {
    it(`has examples/${name}.ts as it is`, () => {
      assert.ok(snippets.some(({ code }) => code === readFileSync(path.join(ROOT, `examples/${name}.ts`), 'utf8')));
    });
  }

  it('has every event with its data, and says which are not sent yet', () => {
    const rows = [...readme.matchAll(/^\| `([a-z._]+)` \| (.*) \| ((?:`\w+`(?:, )?)+) \|$/gm)]
      .map(([, type, when, data]) => [type, /coming soon/i.test(when!), [...data!.matchAll(/`(\w+)`/g)].map((match) => match[1])]);
    assert.deepEqual(rows, Object.entries<any>(spec.webhooks).map(([type, { post }]) => // eslint-disable-line @typescript-eslint/no-explicit-any
      [type, post['x-status'] !== 'available', Object.keys(post.requestBody.content['application/json'].schema.properties.data.properties)]));
    // Nothing says it of an event that is sent.
    const soon = Object.values<any>(spec.webhooks).some(({ post }) => post['x-status'] !== 'available'); // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const file of ['README.md', 'src/generated/types.ts']) assert.equal(/coming soon/i.test(read(file)), soon, file);
  });

  it('has the spec\'s numbers', () => {
    const { requestsPerMinute, retryAfterSeconds } = spec['x-rate-limit'];
    assert.ok(readme.includes(`more than ${requestsPerMinute} requests in a minute`));
    assert.ok(readme.includes(`${retryAfterSeconds} seconds when you are over the rate limit`));
    const { timeoutSeconds, previousSecretHours, retentionDays, maxBodyBytes } = spec['x-webhook-limits'];
    assert.ok(readme.includes(`Answer within ${timeoutSeconds} seconds`));
    assert.ok(readme.includes(`For ${previousSecretHours} hours`));
    assert.ok(readme.includes(`the last ${retentionDays} days`));
    assert.ok(readme.includes(`up to ${maxBodyBytes / 1024} KB`));
  });

  it('names every error class', async () => {
    const sdk = await import('@chatwise/node');
    for (const [name, value] of Object.entries(sdk)) {
      if (typeof value === 'function' && value.prototype instanceof Error) assert.ok(readme.includes(`\`${name}\``), name);
    }
  });

  it('links only to headings and files that exist', () => {
    const anchors = new Set([...readme.matchAll(/^#+ (.+)$/gm)].map((match) => match[1]!.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-')));
    for (const [, target] of readme.matchAll(/\]\(([^)]+)\)/g)) {
      if (target!.startsWith('#')) assert.ok(anchors.has(target!.slice(1)), target);
      const file = /chatwise-node\/blob\/main\/(.+)$/.exec(target!)?.[1];
      if (file) read(file);
      // npm shows the README without the repository, so relative links would be broken.
      assert.ok(/^(#|https:\/\/)/.test(target!), target);
    }
  });
});
