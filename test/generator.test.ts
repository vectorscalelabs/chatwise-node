import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { read, ROOT, spec } from './support/spec.js';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');

// The specification is downloaded from a website, and what it gives is committed and published.
const FOLDER = path.join(ROOT, '.tmp/generator');

/** What the generator writes for a changed specification, or why it refuses it. */
function generate(change: (copy: typeof spec) => void): { code?: string; refusal?: string } {
  for (const folder of ['scripts', 'spec', 'src/generated']) mkdirSync(path.join(FOLDER, folder), { recursive: true });
  copyFileSync(path.join(ROOT, 'scripts/generate.mjs'), path.join(FOLDER, 'scripts/generate.mjs'));
  const copy = structuredClone(spec);
  change(copy);
  writeFileSync(path.join(FOLDER, 'spec/openapi.json'), JSON.stringify(copy));
  const { status, stderr } = spawnSync(process.execPath, [path.join(FOLDER, 'scripts/generate.mjs')], { encoding: 'utf8' });
  return status === 0 ? { code: readFileSync(path.join(FOLDER, 'src/generated/types.ts'), 'utf8') } : { refusal: stderr };
}

/** Nothing but exported types, which are gone once it is compiled. */
function assertOnlyTypes(code: string) {
  const file = ts.createSourceFile('types.ts', code, ts.ScriptTarget.ES2022);
  assert.deepEqual((file as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics, []);
  assert.ok(file.statements.length > 30);
  for (const statement of file.statements) {
    assert.ok(ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement), statement.getText(file).slice(0, 80));
  }
  const { outputText } = ts.transpileModule(code, { compilerOptions: { removeComments: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  assert.equal(outputText.trim(), 'export {};');
}

describe('the generated types', () => {
  after(() => rmSync(FOLDER, { recursive: true, force: true }));

  it('are only types', () => {
    const code = read('src/generated/types.ts');
    assertOnlyTypes(code);
    assert.equal(generate(() => undefined).code, code);
  });

  const listMessages = (copy: typeof spec) => copy.paths['/v1/messages'].get;
  const message = (copy: typeof spec) => copy.components.schemas.Message.properties;
  const image = (copy: typeof spec) => copy.paths['/v1/messages'].post.requestBody.content['application/json'].schema
    .properties.templateComponents.items.anyOf[0].properties.parameters.items.anyOf[1].properties.image;

  const CODE = 'export const x = globalThis.process';
  const refused: [string, (copy: typeof spec) => void][] = [
    ['a component\'s name', (copy) => { copy.components.schemas[`X {} ${CODE}; interface Y`] = { type: 'object', properties: {} }; }],
    ['the name of a filter', (copy) => { listMessages(copy).parameters.push({ name: `a?: 1 } ${CODE}; interface Y { b`, in: 'query', schema: { type: 'string' } }); }],
    ['an operation\'s name', (copy) => { listMessages(copy).operationId = `x {} ${CODE}`; }],
    ['an event\'s type', (copy) => { copy.webhooks[`a.b */ ${CODE} /*`] = structuredClone(copy.webhooks['message.received']); }],
    ['a line break in a value', (copy) => { message(copy).x = { type: 'string', enum: [`a\n'; ${CODE}`] }; }],
    ['another line separator in a value', (copy) => { message(copy).x = { const: `a\u2028'; ${CODE}` }; }],
    ['a value that is an object', (copy) => { message(copy).x = { const: { toString: CODE } }; }],
    ['a reference to nothing', (copy) => { message(copy).x = { $ref: `#/components/schemas/X; ${CODE}` }; }],
    ['an unknown keyword', (copy) => { image(copy).oneOf = []; }],
    ['an unknown type', (copy) => { message(copy).x = { type: CODE }; }],
    ['a choice between fields that also has a schema', (copy) => { image(copy).anyOf = [{ required: ['link'] }, { required: ['id'], properties: {} }]; }],
    ['a choice between fields with nothing in it', (copy) => { image(copy).anyOf = [{ required: ['link'] }, {}]; }],
    ['a choice between fields that don\'t exist', (copy) => { image(copy).anyOf = [{ required: ['link'] }, { required: ['other'] }]; }],
    ['a choice next to a type it can\'t be combined with', (copy) => { delete image(copy).properties; }],
  ];
  for (const [name, change] of refused) {
    it(`refuse ${name}`, () => {
      const { code, refusal } = generate(change);
      assert.equal(code, undefined);
      assert.match(refusal!, /Error: (Not a |Unknown |anyOf next to )/);
    });
  }

  it('give an event with data of its own a name for it', () => {
    const data = (copy: typeof spec, type: string) => copy.webhooks[type].post.requestBody.content['application/json'].schema.properties.data;
    const { code, refusal } = generate((copy) => {
      data(copy, 'message.read').properties.by = {
        anyOf: [{ type: 'object', properties: { code: { type: 'integer' }, title: { type: 'string' } }, required: ['code', 'title'] }, { type: 'null' }],
      };
      data(copy, 'message.read').required.push('by');
    });
    assert.equal(refusal, undefined);
    assertOnlyTypes(code!);
    for (const [event, name] of [['MessageReceived', 'Message'], ['MessageSent', 'Message'], ['MessageDelivered', 'Message'], ['MessageRead', 'MessageRead'],
      ['MessageFailed', 'MessageFailed'], ['CommentReceived', 'CommentReceived'], ['WebhookTest', 'WebhookTest']]) {
      assert.match(code!, new RegExp(`export interface ${event}Event \\{\n(  .*\n)*  data: ${name}EventData;\n`));
      assert.equal(code!.match(new RegExp(`^export interface ${name}EventData `, 'gm'))?.length, 1);
    }
    assert.match(code!, /export interface MessageReadEventData \{(.|\n)*?\n {2}by: \{\n(.|\n)*?\n {2}\} \| null;\n\}/);
  });

  it('say of an event that it is coming, until it is sent', () => {
    const soon = (code?: string) => code?.match(/coming soon/gi)?.length ?? 0;
    assert.equal(soon(generate(() => undefined).code), Object.values<any>(spec.webhooks).filter(({ post }) => post['x-status'] !== 'available').length); // eslint-disable-line @typescript-eslint/no-explicit-any
    const { code } = generate((copy) => { copy.webhooks['message.read'].post['x-status'] = 'coming-soon'; });
    assert.match(code!, /^ \* - `message\.read` \(coming soon: nothing is sent for it yet\)$/m);
  });

  it('are one for all of an operation\'s successes, which can be worded differently', () => {
    const repeat = (copy: typeof spec) => copy.paths['/v1/conversations/{conversationId}/messages'].post.responses['200'].content['application/json'].schema.properties.data.properties;
    assert.equal(generate((copy) => { repeat(copy).id.description = 'Another description.'; }).code?.length, read('src/generated/types.ts').length - "The message's id.".length + 'Another description.'.length);
    assert.match(generate((copy) => { repeat(copy).replayed = { type: 'boolean' }; }).refusal!, /Error: sendReply has successes that differ/);
  });

  const END = `*/ ${CODE}; /*`;
  const written: [string, (copy: typeof spec) => void][] = [
    ['a list\'s summary', (copy) => { listMessages(copy).summary = END; }],
    ['a request\'s summary', (copy) => { copy.paths['/v1/messages'].post.summary = END; }],
    ['a summary with a line break', (copy) => { listMessages(copy).summary = `x\n${END}`; }],
    ['a filter\'s description', (copy) => { listMessages(copy).parameters[0].description = END; }],
    ['a description that a link is taken out of', (copy) => { listMessages(copy).parameters[0].description = `*[/](/docs/x) ${CODE}; /*`; }],
    ['a field\'s description', (copy) => { message(copy).id.description = END; }],
    ['an event\'s description', (copy) => { copy.webhooks['message.received'].post.description = END; }],
    ['a component\'s description', (copy) => { copy.components.schemas.Message.description = END; }],
    ['a default', (copy) => { listMessages(copy).parameters[0].schema.default = END; }],
    ['a field\'s name', (copy) => { message(copy)[`a'?: 1 } ${CODE}; interface Y { 'b`] = { type: 'string' }; }],
    ['a field\'s name that ends in a backslash', (copy) => { message(copy)['a\\'] = { type: 'string' }; }],
    ['a value', (copy) => { message(copy).x = { type: 'string', enum: [`a' | 'b; ${CODE}`, 'c\\'] }; }],
  ];
  for (const [name, change] of written) {
    it(`have no code from ${name}`, () => {
      const { code, refusal } = generate(change);
      assert.equal(refusal, undefined);
      assertOnlyTypes(code!);
      assert.notEqual(code, read('src/generated/types.ts'));
    });
  }
});
