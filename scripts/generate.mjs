// npm run generate
// Writes src/generated/types.ts, the types of the API's requests, responses and webhook events, from
// spec/openapi.json. With --check it fails when that file is not what the spec gives.
//
// It handles only the JSON Schema keywords the spec uses, and throws on any other, so a change in
// the spec can't silently become a wrong type.
import { readFileSync, writeFileSync } from 'node:fs';

const SPEC = new URL('../spec/openapi.json', import.meta.url);
const OUT = new URL('../src/generated/types.ts', import.meta.url);

/** Names for things the spec writes inline. Everything else is named after its operation. */
const RESULT_NAMES = {
  createWebhookEndpoint: 'WebhookEndpointWithSecret',
  listCategories: 'Category',
  listMessageFiles: 'MessageFile',
  listTeamMembers: 'TeamMember',
  listWebhookEventTypes: 'WebhookEventTypeInfo',
};
/** Parts of requests that get a name of their own, wherever they appear. */
const NAMED_REQUEST_PARTS = [
  ['WhatsappTemplateParam', ['sendMessage', 'templateParams', 'items']],
  ['WhatsappTemplateComponent', ['sendMessage', 'templateComponents', 'items']],
  ['ReplyMedia', ['sendReply', 'media']],
];
/** Enums that get a name, by the values they have. */
const ENUM_NAMES = [
  ['Channel', ['WHATSAPP', 'INSTAGRAM', 'MESSENGER', 'WEBSITE_CHAT']],
  ['MessageDirection', ['inbound', 'outbound']],
  ['ConversationStatus', ['open', 'resolved']],
  ['WhatsappTemplateCategory', ['UTILITY', 'MARKETING', 'AUTHENTICATION']],
  ['WebhookEndpointStatus', ['ACTIVE', 'PAUSED', 'DISABLED']],
  ['WebhookDeliveryStatus', ['PENDING', 'PROCESSING', 'RETRY', 'DELIVERED', 'FAILED', 'CANCELLED']],
  ['KnownWebhookEventType', null], // The subscribable events, from the spec's webhooks.
];

const KNOWN_KEYWORDS = new Set([
  '$ref', 'additionalProperties', 'anyOf', 'const', 'default', 'description', 'enum', 'example', 'examples', 'format', 'items',
  'maxItems', 'maxLength', 'maxProperties', 'maximum', 'minItems', 'minLength', 'minProperties', 'minimum', 'pattern', 'properties',
  'propertyNames', 'required', 'type',
]);

const spec = JSON.parse(readFileSync(SPEC, 'utf8'));
const pascal = (text) => text.replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, first) => first.toUpperCase());
function quote(value) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  // A line break would end the literal.
  if (typeof value !== 'string' || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) throw new Error(`Not a value for a type: ${JSON.stringify(value)}`);
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}
const indent = (text) => text.replace(/^(?=.)/gm, '  ');

/** A name that is written into the code as it is. The spec comes from a website: it can't be allowed to add code. */
function checked(name, pattern = /^[A-Za-z][A-Za-z0-9_]*$/) {
  if (typeof name !== 'string' || !pattern.test(name)) throw new Error(`Not a name for a type or a field: ${JSON.stringify(name)}`);
  return name;
}

const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({ path, method, ...operation })));
const events = Object.entries(spec.webhooks).map(([type, { post }]) => ({ type, ...post }));
for (const { operationId } of operations) checked(operationId);
for (const event of events) checked(event.type, /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/);
for (const name of Object.keys(spec.components.schemas)) checked(name);
ENUM_NAMES.find(([name]) => name === 'KnownWebhookEventType')[1] = events.filter((event) => event['x-subscribable']).map((event) => event.type);

/** A schema without its words and limits, to tell whether two have the same type. */
const shape = (schema) => JSON.stringify(schema, (key, value) => (key === 'description' ? undefined : value));

function doc(text, extra = []) {
  // `/docs/…` links only work on the website.
  const lines = [...(text ? text.replace(/\[([^\]]+)\]\(\/docs[^)]*\)/g, '$1').split('\n') : []), ...extra]
    .map((line) => line.replaceAll('*/', '*\\/').trimEnd());
  if (!lines.length) return '';
  if (lines.length === 1) return `/** ${lines[0]} */\n`;
  return `/**\n${lines.map((line) => ` *${line ? ` ${line}` : ''}`).join('\n')}\n */\n`;
}

/** Limits worth knowing while writing a request. */
function limits(schema) {
  const notes = [];
  if (schema.default !== undefined && typeof schema.default !== 'object') notes.push(`@defaultValue ${schema.default === '' ? "''" : quote(schema.default)}`);
  return notes;
}

const namedParts = [];
const usedNames = new Set();

/**
 * The TypeScript type of a schema. Responses can gain enum values, so theirs stay open to any string;
 * requests list exactly what the API takes, except event types, which grow too.
 */
function type(schema, side) {
  for (const key of Object.keys(schema)) {
    if (!KNOWN_KEYWORDS.has(key)) throw new Error(`Unknown JSON Schema keyword "${key}" in ${JSON.stringify(schema).slice(0, 200)}`);
  }
  if (schema.$ref) {
    const name = schema.$ref.replace('#/components/schemas/', '');
    if (!spec.components.schemas[name]) throw new Error(`Unknown reference ${schema.$ref}`);
    return name;
  }
  if (side === 'request') {
    const part = namedParts.find((named) => named.shape === shape(schema) && !named.writing);
    if (part) return part.name;
  }
  if (schema.const !== undefined) return quote(schema.const);
  if (schema.enum) {
    const values = schema.enum.filter((value) => value !== null);
    const name = ENUM_NAMES.find(([, known]) => known.join() === values.join())?.[0];
    if (name === 'KnownWebhookEventType' && !schema.enum.includes(null)) return 'WebhookEventType';
    if (name) usedNames.add(name);
    const union = name ?? values.map(quote).join(' | ');
    const orNull = schema.enum.includes(null) ? ' | null' : '';
    return (side === 'request' ? union : `Open<${union}>`) + orNull;
  }
  if (schema.anyOf) {
    const { anyOf, ...rest } = schema;
    // An object of which some fields have to be there, such as an image's `link` or `id`.
    if (rest.properties) return `${type(rest, side)} & (${anyOf.map((option) => requiredFields(rest, option, side)).join(' | ')})`;
    if (['type', 'items', 'required', 'additionalProperties'].some((key) => key in rest)) {
      throw new Error(`anyOf next to something this can't combine it with, in ${JSON.stringify(schema).slice(0, 200)}`);
    }
    return [...new Set(anyOf.map((option) => type(option, side)))].join(' | ');
  }
  if (Array.isArray(schema.type)) return schema.type.map((one) => (one === 'null' ? 'null' : type({ ...schema, type: one }, side))).join(' | ');
  switch (schema.type) {
    case 'string':
      return 'string';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      const item = type(schema.items, side);
      const isUnion = schema.items.anyOf || Array.isArray(schema.items.type) || schema.items.enum?.includes(null) || item.startsWith("'");
      return isUnion ? `(${item})[]` : `${item}[]`;
    }
    case 'object': {
      const fields = Object.entries(schema.properties ?? {});
      if (!fields.length) {
        return schema.additionalProperties && schema.additionalProperties !== true
          ? `Record<string, ${type(schema.additionalProperties, side)}>` : 'Record<string, unknown>';
      }
      return `{\n${indent(members(schema, side))}}`;
    }
    case undefined:
      return 'unknown';
    default:
      throw new Error(`Unknown type ${JSON.stringify(schema.type)}`);
  }
}

function requiredFields(object, option, side) {
  const { required, ...others } = option;
  if (!required?.length || Object.keys(others).length || required.some((key) => !object.properties[key])) {
    throw new Error(`Unknown kind of anyOf in an object: ${JSON.stringify(option).slice(0, 200)}`);
  }
  return `{ ${required.map((key) => `${key}: ${type(object.properties[key], side)}`).join('; ')} }`;
}

function members(schema, side) {
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([key, value]) => {
    const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key);
    const optional = !required.has(key);
    // `| undefined` lets callers pass undefined under exactOptionalPropertyTypes.
    const written = type(value, side);
    return `${doc(value.description, side === 'response' ? [] : limits(value))}${name}${optional ? '?' : ''}: ${written}${optional && side !== 'response' ? ' | undefined' : ''};\n`;
  }).join('');
}

function declare(name, schema, side, description = schema.description) {
  if (schema.type === 'object' && !schema.anyOf && schema.properties && Object.keys(schema.properties).length) {
    return `${doc(description)}export interface ${name} {\n${indent(members(schema, side))}}\n`;
  }
  return `${doc(description)}export type ${name} = ${type(schema, side)};\n`;
}

const json = (content) => content?.content?.['application/json'];
function success({ operationId, responses }) {
  const [schema, ...others] = Object.entries(responses).filter(([status]) => status.startsWith('2')).map(([, response]) => json(response).schema);
  if (others.some((other) => shape(other) !== shape(schema))) throw new Error(`${operationId} has successes that differ`);
  return schema;
}
const bodySchema = (operation) => json(operation.requestBody)?.schema;

for (const [name, [operationId, ...steps]] of NAMED_REQUEST_PARTS) {
  let schema = bodySchema(operations.find((operation) => operation.operationId === operationId));
  for (const step of steps) schema = schema.properties?.[step] ?? schema[step];
  if (!schema) throw new Error(`${name}: nothing at ${operationId}.${steps.join('.')}`);
  namedParts.push({ name, schema, shape: shape(schema) });
}

const sections = [];

// The objects in the spec's components, except the error bodies, which the error classes replace.
const errorNames = new Set(['Error', 'CodedError', 'FieldError', 'ValidationErrors']);
for (const [name, schema] of Object.entries(spec.components.schemas)) {
  if (!errorNames.has(name)) sections.push(declare(name, schema, 'response'));
}

for (const { name, schema } of namedParts) {
  const part = namedParts.find((one) => one.name === name);
  part.writing = true;
  sections.push(declare(name, schema, 'request'));
  part.writing = false;
}

for (const operation of operations) {
  const Name = pascal(operation.operationId);
  const query = (operation.parameters ?? []).filter((parameter) => parameter.in === 'query');
  const body = bodySchema(operation);
  if (query.length && body) throw new Error(`${Name} has both a query and a body`);
  if (query.length) {
    const fields = query.map((parameter) => {
      const { schema } = parameter;
      const isBoolean = schema.enum?.join() === 'true,false';
      // Times can be a Date, which the client turns into ISO 8601, and `true` and `false` booleans.
      const written = isBoolean ? 'boolean' : schema.format === 'date-time' ? 'Date | string' : type(schema, 'request');
      return `${doc(parameter.description, limits(schema))}${checked(parameter.name)}${parameter.required ? '' : '?'}: ${written}${parameter.required ? '' : ' | undefined'};\n`;
    }).join('');
    sections.push(`${doc(`The filters of "${operation.summary}".`)}export interface ${Name}Params {\n${indent(fields)}}\n`);
  }
  if (body) sections.push(declare(`${Name}Params`, body, 'request', `The body of "${operation.summary}".`));

  // Responses are `{ data }`, and lists with pages `{ data, pagination }`.
  const { properties } = success(operation);
  const item = properties.data.type === 'array' ? properties.data.items : properties.data;
  const isPage = 'pagination' in properties;
  if (Object.keys(properties).some((key) => key !== 'data' && key !== 'pagination')) throw new Error(`${Name} answers with more than data and pagination`);
  if (!item.$ref) {
    if (isPage) throw new Error(`${Name} is a list of something without a name`);
    const name = RESULT_NAMES[operation.operationId] ?? `${Name}Result`;
    sections.push(declare(name, item, 'response', `What "${operation.summary}" answers.`));
  }
}

// Webhook events. Message events that have the same data share a name for it. One with more has its own.
const dataShapes = new Map();
for (const event of events) {
  const { data } = json(event.requestBody).schema.properties;
  if (data.properties && Object.keys(data.properties).length) dataShapes.set(shape(data), [...(dataShapes.get(shape(data)) ?? []), event.type]);
}
const dataNames = new Map();
for (const [key, types] of dataShapes) {
  const prefix = types.length > 1 && types.every((name) => name.startsWith('message.')) ? 'Message' : pascal(types[0]);
  const name = `${prefix}EventData`;
  if ([...dataNames.values()].includes(name)) throw new Error(`Two kinds of data for ${name}`);
  dataNames.set(key, name);
  const event = events.find((one) => one.type === types[0]);
  sections.push(declare(name, json(event.requestBody).schema.properties.data, 'response', `The \`data\` of ${types.map((one) => `\`${one}\``).join(', ')}.`));
}
for (const event of events) {
  const { schema } = json(event.requestBody);
  const name = dataNames.get(shape(schema.properties.data));
  const fields = { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'data')) };
  const { description } = schema.properties.data;
  const data = `${doc(description)}data: ${name ?? 'Record<string, unknown>'};\n`;
  sections.push(`${doc(event.description)}export interface ${pascal(event.type)}Event {\n${indent(members(fields, 'response') + data)}}\n`);
}
sections.push(`/** Every event this version knows. */\nexport type KnownWebhookEvent =\n${events.map((event) => `  | ${pascal(event.type)}Event`).join('\n')};\n`);

const comingSoon = events.filter((event) => event['x-status'] !== 'available').map((event) => event.type);
const subscribable = events.filter((event) => event['x-subscribable']);
const preamble = [
  '// Generated by `npm run generate` from spec/openapi.json. Don\'t edit.\n',
  '/** One of these values, or one the API added after this version was released. */\nexport type Open<Known extends string> = Known | (string & {});\n',
  ...ENUM_NAMES.filter(([name]) => usedNames.has(name)).map(([name, values]) => `export type ${name} = ${values.map(quote).join(' | ')};\n`),
  `/**\n * The events an endpoint can subscribe to.\n *\n${subscribable.map((event) =>
    ` * - \`${event.type}\`${comingSoon.includes(event.type) ? ' (coming soon: nothing is sent for it yet)' : ''}`).join('\n')}\n */\nexport type KnownWebhookEventType = ${subscribable.map((event) => quote(event.type)).join(' | ')};\n`,
  '/** An event to subscribe to: one this version knows, or a newer one. */\nexport type WebhookEventType = Open<KnownWebhookEventType>;\n',
];
const text = `${[...preamble, ...sections].join('\n')}`;

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    // Reported below.
  }
  if (current !== text) {
    console.error('src/generated/types.ts is not what spec/openapi.json gives. Run `npm run generate`.');
    process.exit(1);
  }
  console.log('src/generated/types.ts is up to date.');
} else {
  writeFileSync(OUT, text);
  console.log(`src/generated/types.ts: ${operations.length} operations, ${events.length} events.`);
}
