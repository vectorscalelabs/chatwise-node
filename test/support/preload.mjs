// Loaded before an example runs: answers its API calls from the spec, and gives its server a free port.
import { readFileSync } from 'node:fs';
import net from 'node:net';

const spec = JSON.parse(readFileSync('spec/openapi.json', 'utf8'));
const routes = Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) =>
  ({ method: method.toUpperCase(), pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '([^/]+)')}$`), operation })));

const answers = JSON.parse(process.env.EXAMPLE_ANSWERS ?? '[]');

const report = (message) => process.send?.(message);

globalThis.fetch = async (url, init = {}) => {
  const { origin, pathname, search } = new URL(url);
  // A message's file. Whoever has the address has the file: it must not get the API key.
  if (origin === 'https://files.example.com') {
    const sent = JSON.stringify([url, ...new globalThis.Headers(init.headers)]);
    if (/"authorization"/.test(sent) || sent.includes(process.env.CHATWISE_API_KEY)) throw new Error('An example sent the key with a file');
    return new Response('A file.');
  }
  const route = routes.find(({ method, pattern }) => method === init.method && pattern.test(pathname));
  if (origin !== 'https://api.chatwise.so' || !route) throw new Error(`An example called ${init.method} ${url}`);
  if (init.headers.Authorization !== `Bearer ${process.env.CHATWISE_API_KEY}`) throw new Error('An example sent no key');
  report({ operationId: route.operation.operationId, search, body: init.body && JSON.parse(init.body), idempotencyKey: init.headers['Idempotency-Key'] });

  // What a test wants it to answer instead, once each.
  const instead = answers.shift();
  if (instead) return new Response(JSON.stringify(instead.body), { status: instead.status, headers: { 'content-type': 'application/json' } });

  // The spec has an example of every answer. Ids that are "404" don't exist.
  const missing = pathname.endsWith('/404');
  const [status, response] = Object.entries(route.operation.responses).find(([code]) => (missing ? code === '404' : code.startsWith('2')));
  const { example, examples } = response.content['application/json'];
  const body = structuredClone(missing ? spec.components.examples[Object.keys(examples)[0]].value : example);
  // One more page, so that the examples that read pages read two.
  if (body.pagination) body.pagination.nextCursor = search.includes('cursor=') ? null : 'bmV4dA';
  return new Response(JSON.stringify(body), { status: Number(status), headers: { 'content-type': 'application/json' } });
};

const { listen } = net.Server.prototype;
net.Server.prototype.listen = function listenOnAFreePort(...args) {
  const callback = args.find((arg) => typeof arg === 'function');
  return listen.call(this, 0, '127.0.0.1', () => {
    report({ port: this.address().port });
    callback?.();
  });
};
