// npm run check:package [-- --keep <folder>]
// Packs the package and uses it the way its users do: installed from the tarball, from ES modules,
// CommonJS and TypeScript, and bundled. With --keep, puts the tarball it checked into the folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** The largest the package may be when installed. Raise it knowingly. */
const MAX_UNPACKED_BYTES = 424 * 1024;

const root = fileURLToPath(new URL('..', import.meta.url));
const work = mkdtempSync(path.join(tmpdir(), 'chatwise-node-'));
const run = (command, args, cwd = work) => {
  try {
    return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw new Error(`${command} ${args.join(' ')}\n${error.stdout}${error.stderr}`, { cause: error });
  }
};
const node = (...args) => run(process.execPath, args);
const step = (name) => console.log(`  ${name}`);
const write = (file, text) => writeFileSync(path.join(work, file), text);

try {
  const [packed] = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work], root));
  const tarball = path.join(work, packed.filename);
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

  step(`${packed.filename}: ${packed.files.length} files, ${packed.size} bytes packed, ${packed.unpackedSize} unpacked`);
  const modules = ['client', 'core/errors', 'core/http', 'core/pagination', 'generated/types', 'index', 'version', 'webhooks',
    'resources/automations', 'resources/categories', 'resources/conversations', 'resources/inbox-metrics', 'resources/messages',
    'resources/team-members', 'resources/webhook-deliveries', 'resources/webhook-endpoints', 'resources/webhook-event-types',
    'resources/whatsapp-templates'];
  assert.deepEqual(packed.files.map(({ path: file }) => file).sort(), [
    'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json',
    ...['cjs', 'esm'].flatMap((format) => [`dist/${format}/package.json`, ...modules.flatMap((name) => [`dist/${format}/${name}.d.ts`, `dist/${format}/${name}.js`])]),
  ].sort(), 'the tarball has exactly the files of the package');
  assert.ok(packed.unpackedSize <= MAX_UNPACKED_BYTES, `${packed.unpackedSize} bytes is more than ${MAX_UNPACKED_BYTES}`);

  step('publint and Are The Types Wrong');
  run(path.join(root, 'node_modules/.bin/publint'), [tarball, '--strict']);
  run(path.join(root, 'node_modules/.bin/attw'), [tarball, '--format', 'ascii']);

  step('npm install, offline');
  write('package.json', JSON.stringify({ name: 'consumer', version: '1.0.0', private: true }));
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tarball]);
  const installed = JSON.parse(run('npm', ['ls', '--all', '--json']));
  assert.deepEqual(Object.keys(installed.dependencies), [manifest.name]);
  assert.equal(installed.dependencies[manifest.name].version, manifest.version);
  assert.equal(installed.dependencies[manifest.name].dependencies, undefined, 'it brings nothing with it');

  step('import, require and import()');
  const use = `
    const client = new sdk.Chatwise({ apiKey: 'cw_test_made_up', fetch: async () => new Response('{"data":[]}') });
    client.webhookEndpoints.list().then((list) => {
      if (!Array.isArray(list) || list.length) throw new Error('not the answer');
      try { sdk.verifyWebhook({ payload: '{}', headers: {}, secret: 'whsec_' + Buffer.alloc(32, 1).toString('base64') }); } catch (error) {
        if (!(error instanceof sdk.WebhookVerificationError) || error.code !== 'missing_header') throw error;
        console.log(JSON.stringify(Object.keys(sdk).filter((name) => name !== 'default' && name !== '__esModule' && name !== 'module.exports').sort()));
      }
    });`;
  write('use.mjs', `import * as sdk from '${manifest.name}';${use}`);
  write('use.cjs', `const sdk = require('${manifest.name}');${use}`);
  write('dynamic.cjs', `import('${manifest.name}').then((sdk) => {${use}});`);
  const names = ['use.mjs', 'use.cjs', 'dynamic.cjs'].map((file) => JSON.parse(node(file)));
  assert.ok(names[0].includes('Chatwise') && names[0].includes('verifyWebhook'));
  assert.deepEqual(names[1], names[0]);
  assert.deepEqual(names[2], names[0]);
  for (const inside of ['dist/esm/index.js', 'dist/cjs/client.js', 'src/index.ts']) {
    assert.throws(() => node('-e', `require('${manifest.name}/${inside}')`), /ERR_PACKAGE_PATH_NOT_EXPORTED/, 'only the package itself can be imported');
  }

  const source = `
    import { Chatwise, NotFoundError, verifyWebhook, type Conversation, type WebhookEvent } from '${manifest.name}';
    export async function main(): Promise<string[]> {
      const chatwise = new Chatwise({ apiKey: 'cw_test_made_up', timeoutMs: 1000 });
      const found: Conversation[] = [];
      try {
        for await (const conversation of chatwise.conversations.list({ channel: 'WHATSAPP' })) found.push(conversation);
        const page = await chatwise.messages.list({ from: new Date() });
        const ids: string[] = page.data.map(({ id }) => id);
        return ids;
      } catch (error) {
        if (error instanceof NotFoundError) return [error.message, String(error.status)];
        throw error;
      }
    }
    export function receive(payload: string): string {
      const event: WebhookEvent = verifyWebhook({ payload, headers: {}, secret: 'x' });
      return event.type === 'message.received' ? event.data.message.id : event.type;
    }
    // @ts-expect-error: an id is a string
    export const wrong = (chatwise: Chatwise) => chatwise.conversations.get(1);`;
  for (const extension of ['mts', 'cts', 'ts']) write(`typed.${extension}`, source);
  // What a program or library with `declaration` or `composite` writes: TypeScript has to be able to name every type.
  const declared = `
    import { APIError, Chatwise, verifyWebhook, type WebhookEvent } from '${manifest.name}';
    export function typeOf(event: WebhookEvent) { return event.type; }
    export const arrow = (event: WebhookEvent) => ({ type: event.type, data: event.data });
    export class Handler {
      constructor(private readonly event: WebhookEvent) {}
      get type() { return this.event.type; }
    }
    export const received = (payload: string) => {
      const event = verifyWebhook({ payload, headers: {}, secret: 'x' });
      return event.type === 'message.received' ? event.data : event.type;
    };
    export const details = (...[details]: ConstructorParameters<typeof APIError>) => details;
    export class OwnError extends APIError {}
    export const client = new Chatwise({ apiKey: 'cw_test_made_up' });
    export const options = (...args: ConstructorParameters<typeof Chatwise>) => args;
    export const listed = client.messages.list();
    export const page = async () => (await listed).data;
    export const each = async () => { for await (const message of listed) return message; };
    export const send = (...args: Parameters<typeof client.messages.send>) => client.messages.send(...args);
    export const reply = (...args: Parameters<typeof client.messages.reply>) => client.messages.reply(...args);
    export const files = async () => (await client.messages.listFiles('1', '2')).map(({ url }) => url);
    export const create = (...args: Parameters<typeof client.whatsappTemplates.create>) => client.whatsappTemplates.create(...args);
    export const endpoints = async () => [await client.webhookEndpoints.list(), await client.webhookDeliveries.get('wd_1')] as const;
    export const { conversations, whatsappTemplates, webhookEventTypes } = client;`;
  for (const extension of ['mts', 'cts', 'ts']) write(`declared.${extension}`, declared);
  // Without Node's types and the DOM's, and with library types checked.
  const strict = ['--strict', '--exactOptionalPropertyTypes', '--skipLibCheck', 'false', '--target', 'es2022', '--lib', 'es2022'];
  for (const name of ['typescript5', 'typescript', 'typescript7']) {
    const { version } = JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
    step(`TypeScript ${version}: node16 (ES modules and CommonJS) and bundler`);
    const tsc = (...args) => node(path.join(root, 'node_modules', name, 'bin/tsc'), ...strict, ...args);
    for (const [module, resolution, extensions] of [['node16', 'node16', ['mts', 'cts']], ['esnext', 'bundler', ['ts']]]) {
      const as = ['--module', module, '--moduleResolution', resolution];
      const files = (kind) => extensions.map((extension) => `${kind}.${extension}`);
      tsc('--noEmit', ...as, ...files('typed'));
      tsc('--declaration', '--emitDeclarationOnly', '--outDir', `out-${name}`, ...as, ...files('declared'));
      // They are for others, so they have to compile too.
      tsc('--noEmit', ...as, ...extensions.map((extension) => `out-${name}/declared.d.${extension}`));
    }
  }

  step('bundled: what is not used is left out');
  const bundle = async (code) => {
    const { outputFiles: [file] } = await build({
      stdin: { contents: code, resolveDir: work }, bundle: true, minify: true, format: 'esm', platform: 'node', target: 'node20', write: false, logLevel: 'silent',
    });
    return file.text;
  };
  const onlyVerify = await bundle(`import { verifyWebhook } from '${manifest.name}'; console.log(verifyWebhook);`);
  const onlyClient = await bundle(`import { Chatwise } from '${manifest.name}'; console.log(new Chatwise());`);
  const nothing = await bundle(`import { Chatwise } from '${manifest.name}';`);
  assert.ok(!/api\.chatwise\.so|Authorization|CHATWISE_API_KEY/.test(onlyVerify), 'verifyWebhook brings the client');
  assert.ok(!/createHmac|timingSafeEqual/.test(onlyClient), 'the client brings verifyWebhook');
  assert.equal(nothing.trim(), '');
  step(`bundled and minified: verifyWebhook ${onlyVerify.length} bytes, Chatwise ${onlyClient.length} bytes`);

  const keep = process.argv.indexOf('--keep');
  if (keep > 0) {
    const folder = path.resolve(process.argv[keep + 1]);
    mkdirSync(folder, { recursive: true });
    copyFileSync(tarball, path.join(folder, packed.filename));
    step(`kept in ${folder}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('The package is good.');
