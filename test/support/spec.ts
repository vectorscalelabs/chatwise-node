import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Ajv2020 as Ajv } from 'ajv/dist/2020.js';

// Compiled tests run from .tmp/test, so paths are resolved from the package's own folder.
export const ROOT = process.cwd();
export const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const require = createRequire(import.meta.url);
const { Ajv2020 } = require('ajv/dist/2020.js') as typeof import('ajv/dist/2020.js');
const addFormats = require('ajv-formats') as (ajv: Ajv) => void;

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Schema = Record<string, any>;
export interface Parameter { name: string; in: 'path' | 'query' | 'header'; required?: boolean; schema: Schema; example?: any }
export interface Operation {
  method: string;
  path: string;
  operationId: string;
  summary: string;
  parameters: Parameter[];
  body: Schema | undefined;
  bodyExample: any;
  responses: Record<string, any>;
  scopes: string[];
  conditionalScopes: { scope: string; when: string }[];
}

export const spec = JSON.parse(read('spec/openapi.json')) as Schema;

export const operations: Operation[] = Object.entries<Schema>(spec.paths).flatMap(([route, methods]) =>
  Object.entries<Schema>(methods).map(([method, operation]) => {
    const body = operation.requestBody?.content['application/json'];
    return {
      method: method.toUpperCase(),
      path: route,
      operationId: operation.operationId,
      summary: operation.summary,
      parameters: operation.parameters ?? [],
      body: body?.schema,
      bodyExample: body?.example,
      responses: operation.responses,
      scopes: operation['x-required-scopes'],
      conditionalScopes: operation['x-conditional-scopes'] ?? [],
    };
  }));

export const operation = (operationId: string): Operation => {
  const found = operations.find((one) => one.operationId === operationId);
  if (!found) throw new Error(`The spec has no operation ${operationId}`);
  return found;
};

/** The operation's successful responses: their status, schema and example. */
export function successes({ responses }: Operation): { status: number; schema: Schema; example: any }[] {
  return Object.entries(responses).filter(([status]) => status.startsWith('2')).map(([status, response]) => {
    const { schema, example } = response.content['application/json'];
    return { status: Number(status), schema, example };
  });
}

/** The first of them. The others, such as that of a repeat, have the same body. */
export const success = (operation: Operation) => successes(operation)[0]!;

/** Each error the operation documents, with an example of its body. */
export function errors({ responses }: Operation): { status: number; name: string; body: any; schema: Schema }[] {
  return Object.entries(responses).filter(([status]) => !status.startsWith('2')).flatMap(([status, response]) => {
    const { examples, schema } = response.content['application/json'];
    return Object.entries<Schema>(examples).map(([name, example]) => ({
      status: Number(status), name, schema, body: spec.components.examples[name]?.value ?? example.value,
    }));
  });
}

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'https://spec.invalid/openapi.json', ...spec });
const compiled = new Map<Schema, ReturnType<typeof ajv.compile>>();

/** What is wrong with a value, or null when it fits the schema. */
export function problems(schema: Schema, value: unknown): string | null {
  let validate = compiled.get(schema);
  if (!validate) {
    // References in the spec are to the whole document.
    const absolute = JSON.parse(JSON.stringify(schema), (key, found) =>
      (key === '$ref' ? `https://spec.invalid/openapi.json${found}` : found)) as Schema;
    validate = ajv.compile(absolute);
    compiled.set(schema, validate);
  }
  return validate(value) ? null : ajv.errorsText(validate.errors);
}
