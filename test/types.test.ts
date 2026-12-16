import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Node, Symbol } from 'typescript';
import { operations, problems, ROOT, spec, success } from './support/spec.js';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');

/** What TypeScript says about a file that isn't on disk. */
function compile(source: string): string[] {
  const file = path.join(ROOT, 'test/types/generated-by-a-test.ts');
  const options = {
    strict: true, noEmit: true, exactOptionalPropertyTypes: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext, types: [], lib: ['lib.es2022.d.ts'],
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (name) => name === file || fileExists(name);
  host.readFile = (name) => (name === file ? source : readFile(name));
  host.getSourceFile = (name, ...rest) => (name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile(name, ...rest));
  const program = ts.createProgram([file], options, host);
  return ts.getPreEmitDiagnostics(program).map(({ messageText, start, file: where }) =>
    `${where?.text.slice(start ?? 0, (start ?? 0) + 60).split('\n')[0]}: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`);
}

const pascal = (name: string) => name[0]!.toUpperCase() + name.slice(1);

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Every value the spec has an example of, with the type it must fit. */
function examples(): [type: string, value: unknown][] {
  const found: [string, unknown][] = [];
  for (const operation of operations) {
    const { schema, example } = success(operation);
    const { data } = schema.properties;
    const item = data.type === 'array' ? data.items : data;
    const names: Record<string, string> = {
      createWebhookEndpoint: 'WebhookEndpointWithSecret', listCategories: 'Category', listMessageFiles: 'MessageFile', listTeamMembers: 'TeamMember',
      listWebhookEventTypes: 'WebhookEventTypeInfo',
    };
    const name = item.$ref?.replace('#/components/schemas/', '') ?? names[operation.operationId] ?? `${pascal(operation.operationId)}Result`;
    for (const value of data.type === 'array' ? example.data : [example.data]) found.push([name, value]);
    if (operation.body) found.push([`${pascal(operation.operationId)}Params`, operation.bodyExample]);
    const query = operation.parameters.filter((parameter) => parameter.in === 'query');
    if (query.length) {
      found.push([`${pascal(operation.operationId)}Params`,
        Object.fromEntries(query.filter(({ example: value, name: field }) => value !== undefined && field !== 'sendable').map((parameter) => [parameter.name, parameter.example]))]);
    }
  }
  for (const [type, { post }] of Object.entries<any>(spec.webhooks)) {
    const name = type.split(/[._]/).map(pascal).join('');
    found.push([`${name}Event`, post.requestBody.content['application/json'].example]);
  }
  return found;
}

describe('the types', () => {
  const header = "import type * as Chatwise from '@chatwise/node';\n";

  it('fit every example in the spec, without the DOM\'s or Node\'s types', () => {
    const lines = examples().map(([type, value], index) => `export const value${index}: Chatwise.${type} = ${JSON.stringify(value)};`);
    assert.ok(lines.length > 35);
    assert.deepEqual(compile(header + lines.join('\n')), []);
  });

  it('have every field of the spec\'s objects, and no other', () => {
    for (const [name, schema] of Object.entries<any>(spec.components.schemas)) {
      if (['Error', 'CodedError', 'FieldError', 'ValidationErrors'].includes(name)) continue;
      const keys = Object.keys(schema.properties).map((key) => `'${key}'`).join(' | ');
      assert.deepEqual(compile(`${header}type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const same: Same<keyof Chatwise.${name}, ${keys}> = true;`), [], name);
    }
  });

  it('are all exported, so that declarations can name them', () => {
    const index = path.join(ROOT, 'dist/esm/index.d.ts');
    const program = ts.createProgram([index], { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: [], lib: ['lib.es2022.d.ts'] });
    const checker = program.getTypeChecker();
    const own = (symbol: Symbol) => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const exported = new Set(checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(index)!)!).map(own));
    assert.ok(exported.size > 60);
    const unnamed = new Set<string>();
    const visit = (node: Node): void => {
      const name = ts.isTypeReferenceNode(node) ? node.typeName : ts.isExpressionWithTypeArguments(node) ? node.expression : ts.isTypeQueryNode(node) ? node.exprName : undefined;
      const found = name && checker.getSymbolAtLocation(name);
      const symbol = found && own(found);
      const isOurs = symbol?.declarations?.some((declaration) => declaration.getSourceFile().fileName.includes('/dist/esm/') && !ts.isTypeParameterDeclaration(declaration));
      if (symbol && isOurs && !exported.has(symbol)) unnamed.add(symbol.name);
      ts.forEachChild(node, visit);
    };
    for (const symbol of exported) symbol.declarations?.forEach(visit);
    // The generated ones, which the package's own types of these names are an Omit<…> of. Declarations use those names.
    assert.deepEqual([...unnamed].sort(), ['ListInstagramPostsParams', 'SendMessageParams', 'SendReplyParams']);
  });

  it('allow null exactly where the spec does', () => {
    const nullable = (schema: any): boolean => (Array.isArray(schema.type) && schema.type.includes('null')) || (schema.anyOf ?? []).some((option: any) => option.type === 'null');
    const lines: string[] = [];
    const walk = (schema: any, type: string) => {
      for (const [key, field] of Object.entries<any>(schema.properties ?? {})) {
        const at = `NonNullable<${type}['${key}']>`;
        if ('type' in field || 'anyOf' in field) lines.push(`(null as unknown as Is<null extends ${type}['${key}'] ? true : false>) satisfies ${nullable(field)};`);
        for (const option of [field, ...(field.anyOf ?? [])]) {
          if (option.type === 'object') walk(option, at);
          if (option.type === 'array' && option.items.type === 'object') walk(option.items, `${at}[number]`);
        }
      }
    };
    for (const [name, schema] of Object.entries<any>(spec.components.schemas)) {
      if (!['Error', 'CodedError', 'FieldError', 'ValidationErrors'].includes(name)) walk(schema, `Chatwise.${name}`);
    }
    walk(spec.webhooks['message.received'].post.requestBody.content['application/json'].schema, 'Chatwise.MessageReceivedEvent');
    assert.ok(lines.length > 80 && lines.some((line) => line.endsWith('true;')), String(lines.length));
    assert.deepEqual(compile(`${header}type Is<T extends boolean> = T;\n${lines.join('\n')}`), []);
  });

  it('refuse a request without a field the spec requires, or with one it does not have', () => {
    for (const operation of operations) {
      // A union's required fields differ: test/types/usage.ts has cases of it.
      if (!operation.body || operation.body.anyOf) continue;
      const type = `${pascal(operation.operationId)}Params`;
      assert.ok(compile(`${header}export const value: Chatwise.${type} = ${JSON.stringify({ ...operation.bodyExample, notAField: 1 })};`).length, `${type} with another field`);
      for (const field of operation.body.required ?? []) {
        if (operation.operationId === 'sendMessage' && field === 'channel') continue; // The client sends it.
        const { [field]: _left, ...rest } = operation.bodyExample;
        assert.notEqual(problems(operation.body, rest), null);
        assert.ok(compile(`${header}export const value: Chatwise.${type} = ${JSON.stringify(rest)};`).length, `${type} without ${field}`);
      }
    }
  });
});
